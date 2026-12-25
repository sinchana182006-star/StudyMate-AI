import io
import json
import os
import re
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone

from dotenv import load_dotenv
from flask import (
    Flask,
    flash,
    g,
    get_flashed_messages,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from pypdf import PdfReader
from werkzeug.security import check_password_hash, generate_password_hash

load_dotenv()

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024  # 20 MB upload limit
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    PERMANENT_SESSION_LIFETIME=timedelta(days=7),
)

DEFAULT_URL = "https://us-south.ml.cloud.ibm.com"
DEFAULT_MODEL =  "ibm/granite-4-h-small"
MAX_NOTE_CHARS = 12000  # keep prompts within the model's context window

os.makedirs(app.instance_path, exist_ok=True)


def _secret_key():
    """Session signing key: FLASK_SECRET_KEY if set, else a random key kept in instance/ (git-ignored)."""
    key = os.getenv("FLASK_SECRET_KEY", "").strip()
    if key:
        return key
    path = os.path.join(app.instance_path, "secret_key")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    key = secrets.token_hex(32)
    with open(path, "w", encoding="utf-8") as f:
        f.write(key)
    return key


app.secret_key = _secret_key()
DATABASE = os.path.join(app.instance_path, "studymate.db")

# ---------- Database (SQLite) ----------
SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    characters INTEGER NOT NULL,
    pdf_data BLOB NOT NULL,
    text TEXT NOT NULL,
    summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, created_at);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'ai')),
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
CREATE TABLE IF NOT EXISTS exam_items (
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    progress TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (conversation_id, kind)
);
CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activities_user ON activities(user_id);
"""


def init_db():
    os.makedirs(os.path.dirname(DATABASE), exist_ok=True)
    con = sqlite3.connect(DATABASE)
    try:
        con.execute("PRAGMA foreign_keys = ON")
        con.executescript(SCHEMA)
        con.commit()
    finally:
        con.close()


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DATABASE)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


init_db()

_model = None


class CredentialsMissing(Exception):
    pass


def missing_credentials():
    return [
        name
        for name in ("WATSONX_API_KEY", "WATSONX_PROJECT_ID")
        if not os.getenv(name, "").strip()
    ]


def get_model():
    global _model
    missing = missing_credentials()
    if missing:
        raise CredentialsMissing(
            "IBM watsonx.ai credentials are missing: "
            + ", ".join(missing)
            + ". Copy .env.example to .env, fill in the values, and restart the app."
        )
    if _model is None:
        from ibm_watsonx_ai import Credentials
        from ibm_watsonx_ai.foundation_models import ModelInference

        _model = ModelInference(
            model_id=os.getenv("WATSONX_MODEL_ID", DEFAULT_MODEL),
            credentials=Credentials(
                url=os.getenv("WATSONX_URL", DEFAULT_URL),
                api_key=os.environ["WATSONX_API_KEY"],
            ),
            project_id=os.environ["WATSONX_PROJECT_ID"],
            params={"max_tokens": 1500, "temperature": 0.2},
        )
    return _model


def ask_granite(instruction, notes, extra="", max_tokens=None):
    model = get_model()
    messages = [
        {
            "role": "system",
            "content": "You are StudyMate AI, a helpful study assistant. "
            "Use only the student's notes provided by the user.",
        },
        {
            "role": "user",
            "content": f"{instruction}\n\n{extra}\n\nNOTES:\n{notes[:MAX_NOTE_CHARS]}",
        },
    ]
    params = {"max_tokens": max_tokens, "temperature": 0.2} if max_tokens else None
    response = model.chat(messages=messages, params=params)
    return response["choices"][0]["message"]["content"].strip()


def get_notes():
    """Notes of the logged-in user's conversation named by doc_id (other users' ids are rejected)."""
    data = request.get_json(silent=True) or {}
    doc_id = data.get("doc_id")
    row = None
    if isinstance(doc_id, str):
        row = get_db().execute(
            "SELECT id, text FROM conversations WHERE id = ? AND user_id = ?",
            (doc_id, g.user["id"]),
        ).fetchone()
    if not row:
        return None, data, (jsonify(error="Please upload a PDF first."), 400)
    g.conversation_id = row["id"]
    return row["text"], data, None


def record_activity(label):
    """Log a study activity and mark the current conversation as recently used."""
    db = get_db()
    stamp = now()
    db.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (stamp, g.conversation_id))
    db.execute(
        "INSERT INTO activities (user_id, conversation_id, label, created_at) VALUES (?, ?, ?, ?)",
        (g.user["id"], g.conversation_id, label, stamp),
    )
    db.commit()


def save_exchange(kind, user_text, ai_text):
    db = get_db()
    stamp = now()
    db.executemany(
        "INSERT INTO messages (conversation_id, role, kind, content, created_at) VALUES (?, ?, ?, ?, ?)",
        [
            (g.conversation_id, "user", kind, user_text, stamp),
            (g.conversation_id, "ai", kind, ai_text, stamp),
        ],
    )
    db.commit()


def run_ai(fn):
    try:
        return jsonify(fn())
    except CredentialsMissing as e:
        return jsonify(error=str(e)), 503
    except Exception as e:  # surface IBM API errors to the user
        return jsonify(error=f"AI request failed: {e}"), 502


# ---------- Authentication ----------
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DUMMY_HASH = generate_password_hash("not-a-real-password")  # keeps login timing similar for unknown emails
PUBLIC_ENDPOINTS = {"login", "register", "static"}


@app.before_request
def load_user():
    g.user = None
    user_id = session.get("user_id")
    if user_id is not None:
        g.user = get_db().execute(
            "SELECT id, name, email FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        if g.user is None:
            session.clear()
    if request.endpoint is None or request.endpoint in PUBLIC_ENDPOINTS or g.user:
        return None
    if request.path.startswith("/api/"):
        return jsonify(error="Please log in to continue."), 401
    return redirect(url_for("login"))


@app.after_request
def no_store(response):
    if request.endpoint != "static":
        response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/register", methods=["GET", "POST"])
def register():
    if g.user:
        return redirect(url_for("index"))
    form = {"name": "", "email": ""}
    error = None
    if request.method == "POST":
        name = request.form.get("name", "").strip()
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        confirm = request.form.get("confirm_password", "")
        form = {"name": name, "email": email}
        if not (name and email and password and confirm):
            error = "Please fill in all fields."
        elif not 2 <= len(name) <= 80:
            error = "Full name must be between 2 and 80 characters."
        elif len(email) > 254 or not EMAIL_RE.match(email):
            error = "Please enter a valid email address."
        elif not 8 <= len(password) <= 128:
            error = "Password must be between 8 and 128 characters."
        elif password != confirm:
            error = "Passwords do not match."
        else:
            try:
                db = get_db()
                db.execute(
                    "INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
                    (name, email, generate_password_hash(password), now()),
                )
                db.commit()
            except sqlite3.IntegrityError:
                error = "An account with this email already exists."
            else:
                flash("Account created successfully. Please log in.")
                return redirect(url_for("login"))
    return render_template("register.html", error=error, form=form), (400 if error else 200)


@app.route("/login", methods=["GET", "POST"])
def login():
    if g.user:
        return redirect(url_for("index"))
    email = ""
    error = None
    status = 200
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        if not email or not password:
            error, status = "Please enter your email and password.", 400
        elif not EMAIL_RE.match(email):
            error, status = "Please enter a valid email address.", 400
        else:
            user = get_db().execute(
                "SELECT id, password_hash FROM users WHERE email = ?", (email,)
            ).fetchone()
            valid = check_password_hash(user["password_hash"] if user else DUMMY_HASH, password)
            if user and valid:
                session.clear()
                session["user_id"] = user["id"]
                session.permanent = True
                return redirect(url_for("index"))
            error, status = "Incorrect email or password.", 401
    messages = get_flashed_messages()
    return render_template("login.html", error=error, email=email, messages=messages), status


@app.route("/logout", methods=["POST"])
def logout():
    session.clear()  # saved study history stays in the database
    return redirect(url_for("login"))


@app.route("/")
def index():
    return render_template("index.html", user=g.user)


@app.route("/api/status")
def status():
    missing = missing_credentials()
    return jsonify(
        configured=not missing,
        message=(
            "IBM watsonx.ai credentials are missing ("
            + ", ".join(missing)
            + "). Copy .env.example to .env, fill it in, and restart the app."
            if missing
            else ""
        ),
    )


@app.route("/api/upload", methods=["POST"])
def upload():
    file = request.files.get("file")
    # Keep only the base file name (never a client-supplied path)
    filename = os.path.basename((file.filename or "").replace("\\", "/"))[:200] if file else ""
    if not filename.lower().endswith(".pdf"):
        return jsonify(error="Please choose a PDF file."), 400
    pdf_bytes = file.read()
    if b"%PDF-" not in pdf_bytes[:1024]:
        return jsonify(error="Could not read this PDF. Is it corrupted or password protected?"), 400
    try:
        reader = PdfReader(io.BytesIO(pdf_bytes))
        text = "\n".join((page.extract_text() or "") for page in reader.pages).strip()
    except Exception:
        return jsonify(error="Could not read this PDF. Is it corrupted or password protected?"), 400
    if not text:
        return jsonify(error="No text found. Scanned/image-only PDFs are not supported."), 400

    # Every upload becomes a new saved conversation named after the file
    doc_id = uuid.uuid4().hex
    stamp = now()
    db = get_db()
    db.execute(
        "INSERT INTO conversations (id, user_id, filename, size_bytes, characters, pdf_data, text, "
        "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (doc_id, g.user["id"], filename, len(pdf_bytes), len(text), pdf_bytes, text, stamp, stamp),
    )
    db.commit()
    g.conversation_id = doc_id
    record_activity("Uploaded notes")
    return jsonify(
        doc_id=doc_id,
        filename=filename,
        size=len(pdf_bytes),
        characters=len(text),
        truncated=len(text) > MAX_NOTE_CHARS,
        preview=text[:1500],
    )


@app.route("/api/summarize", methods=["POST"])
def summarize():
    notes, _, err = get_notes()
    if err:
        return err

    def build():
        result = ask_granite(
            "Summarize these study notes clearly using exactly these four headings, each on "
            "its own line, in this order: 'Overview', 'Key Points', 'Important Information', "
            "'Conclusion'. Under Overview write 2-3 sentences. Under Key Points, Important "
            "Information and Conclusion write short bullet points starting with '- '. "
            "Do not add any other headings.",
            notes,
        )
        db = get_db()
        db.execute("UPDATE conversations SET summary = ? WHERE id = ?", (result, g.conversation_id))
        db.commit()
        record_activity("Summarized notes")
        return {"result": result}

    return run_ai(build)


@app.route("/api/ask", methods=["POST"])
def ask():
    notes, data, err = get_notes()
    if err:
        return err
    question = (data.get("question") or "").strip()
    if not question:
        return jsonify(error="Please type a question."), 400

    def build():
        result = ask_granite(
            "Answer the student's question using only the notes below. "
            "If the answer is not in the notes, say so.",
            notes,
            extra=f"QUESTION: {question}",
        )
        save_exchange("chat", question, result)
        record_activity("Asked AI a question")
        return {"result": result}

    return run_ai(build)


TOOL_PROMPTS = {
    "explain": (
        "Explain the topic below in simple, easy-to-understand language, based on the "
        "student's notes. Use short paragraphs and a simple analogy where it helps."
    ),
    "examples": (
        "Give 3 practical real-life examples that illustrate the topic or text below, "
        "based on the student's notes. For each example, briefly say how it relates to the notes."
    ),
    "simplify": (
        "Rewrite the text below, taken from the student's notes, in clear, easy language "
        "that a beginner can follow. Keep all the important facts."
    ),
    "translate": (
        "Explain the topic or text below, based on the student's notes, in simple language, "
        "then write that explanation in {language}. Reply in {language}."
    ),
}


TOOL_LABELS = {
    "explain": "Explain This Topic",
    "examples": "Real-Life Examples",
    "simplify": "Simplify My Notes",
    "translate": "Translate Explanation",
}


@app.route("/api/tool", methods=["POST"])
def tool():
    notes, data, err = get_notes()
    if err:
        return err
    name = data.get("tool")
    if name not in TOOL_PROMPTS:
        return jsonify(error="Unknown AI tool."), 400
    text = (data.get("text") or "").strip()
    language = (data.get("language") or "").strip()
    if name == "translate" and not language:
        return jsonify(error="Please select a language."), 400
    if not text and name != "simplify":
        return jsonify(error="Please enter a topic or paste text from your notes."), 400
    instruction = TOOL_PROMPTS[name].replace("{language}", language)

    def build():
        result = ask_granite(
            instruction,
            notes,
            extra=f"TOPIC OR TEXT: {text or 'the whole notes below'}",
        )
        shown = f"{TOOL_LABELS[name]}: {text or 'my whole notes'}"
        if language:
            shown += f" ({language})"
        save_exchange(name, shown, result)
        record_activity(f"Used {TOOL_LABELS[name]}")
        return {"result": result}

    return run_ai(build)


def parse_json(text):
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("The model did not return valid JSON. Please try again.")
    return json.loads(text[start : end + 1])


@app.route("/api/exam", methods=["POST"])
def exam():
    notes, _, err = get_notes()
    if err:
        return err

    def build():
        raw = ask_granite(
            "Create exam preparation material from the notes. Respond with ONLY valid JSON "
            'in this exact shape: {"important_questions": [{"question": "...", "answer": "..."}], '
            '"mcqs": [{"question": "...", "options": ["A text", "B text", "C text", "D text"], '
            '"answer": "A"}]}. Provide 5 important_questions with short model answers and '
            "5 mcqs with exactly 4 options each; \"answer\" must be the letter A, B, C or D.",
            notes,
        )
        return parse_json(raw)

    return run_ai(build)


# ---------- Exam Preparation workspace (six interactive features) ----------
LETTERS = "ABCD"


def _text(value):
    return str(value).strip() if value is not None else ""


def _require(items, label):
    if not items:
        raise ValueError(f"The AI did not return valid {label}. Please try again.")
    return items


def _list(value):
    return value if isinstance(value, list) else []


def clean_mcqs(items):
    result = []
    for item in _list(items):
        if not isinstance(item, dict):
            continue
        question = _text(item.get("question"))
        options = [
            re.sub(r"^\(?[A-Da-d][.):]\s+", "", _text(o)) for o in _list(item.get("options"))
        ][:4]
        answer = _text(item.get("answer"))
        letter = answer[:1].upper()
        if len(options) == 4 and answer in options:  # model gave the option text
            letter = LETTERS[options.index(answer)]
        if not question or len(options) < 4 or not all(options) or letter not in LETTERS:
            continue
        result.append(
            {
                "question": question,
                "options": options,
                "answer": letter,
                "explanation": _text(item.get("explanation")),
            }
        )
    return _require(result, "multiple-choice questions")


def clean_pairs(items, keys, label):
    result = []
    for item in _list(items):
        if isinstance(item, dict) and all(_text(item.get(k)) for k in keys):
            result.append({k: _text(item.get(k)) for k in keys})
    return _require(result, label)


def clean_plan(items):
    plan = []
    for n, day in enumerate(_list(items), start=1):
        if not isinstance(day, dict):
            continue
        sessions = [
            {
                "topic": _text(s.get("topic")),
                "duration": _text(s.get("duration")),
                "activity": _text(s.get("activity")),
            }
            for s in _list(day.get("sessions"))
            if isinstance(s, dict) and _text(s.get("topic"))
        ]
        if sessions:
            plan.append({"day": n, "title": _text(day.get("title")), "sessions": sessions})
    return _require(plan, "a study plan")


MARK_GUIDE = {
    2: (6, "Each answer is 1-2 sentences.", 2000),
    5: (5, "Each answer is about 80-100 words covering the key points.", 3000),
    10: (4, "Each answer is about 200 words, structured as introduction, main points and conclusion.", 4000),
}
MCQ_SHAPE = (
    '{"mcqs": [{"question": "...", "options": ["text A", "text B", "text C", "text D"], '
    '"answer": "A", "explanation": "..."}]}'
)


def mcq_prompt(count):
    return (
        f"Create {count} multiple-choice questions from the notes. Each has exactly 4 options "
        "written without letter prefixes, one correct answer given as the letter A, B, C or D, "
        "and a one or two sentence explanation. Respond with ONLY valid JSON in this exact "
        "shape: " + MCQ_SHAPE
    )


def build_exam(kind, notes, data):
    if kind == "questions":
        marks = data.get("marks")
        if marks not in MARK_GUIDE:
            raise ValueError("Please choose 2, 5 or 10 marks.")
        count, guide, tokens = MARK_GUIDE[marks]
        raw = ask_granite(
            f"Create {count} important {marks}-mark exam questions from the notes, each with a "
            f"model answer. {guide} Respond with ONLY valid JSON in this exact shape: "
            '{"questions": [{"question": "...", "answer": "..."}]}',
            notes,
            max_tokens=tokens,
        )
        items = clean_pairs(parse_json(raw).get("questions"), ("question", "answer"), "questions")
        return {"marks": marks, "questions": items}
    if kind in ("mcq", "mock"):
        count = 5 if kind == "mcq" else 10
        raw = ask_granite(mcq_prompt(count), notes, max_tokens=3500)
        mcqs = clean_mcqs(parse_json(raw).get("mcqs"))
        return {"mcqs": mcqs, "minutes": len(mcqs)}
    if kind == "flashcards":
        raw = ask_granite(
            "Create 10 study flashcards from the notes. 'front' is a short question or term, "
            "'back' is a concise answer or definition. Respond with ONLY valid JSON in this "
            'exact shape: {"flashcards": [{"front": "...", "back": "..."}]}',
            notes,
            max_tokens=2500,
        )
        return {
            "flashcards": clean_pairs(parse_json(raw).get("flashcards"), ("front", "back"), "flashcards")
        }
    if kind == "short":
        raw = ask_granite(
            "Create 5 descriptive short-answer questions from the notes, each needing a 3-5 "
            "sentence answer. Respond with ONLY valid JSON in this exact shape: "
            '{"questions": [{"question": "..."}]}',
            notes,
            max_tokens=1500,
        )
        return {
            "questions": clean_pairs(parse_json(raw).get("questions"), ("question",), "questions")
        }
    if kind == "planner":
        days = data.get("days")
        if not isinstance(days, int) or isinstance(days, bool) or not 1 <= days <= 30:
            raise ValueError("Please choose the number of study days.")
        raw = ask_granite(
            f"Create a {days}-day study timetable based on the topics in the notes. Split the "
            "topics into manageable study sessions (2-4 sessions per day, 30-60 minutes each) "
            "and make the last day a revision day. Respond with ONLY valid JSON in this exact "
            'shape: {"plan": [{"title": "theme of the day", "sessions": [{"topic": "...", '
            '"duration": "45 min", "activity": "what to do"}]}]}',
            notes,
            max_tokens=4000,
        )
        return {"days": days, "plan": clean_plan(parse_json(raw).get("plan"))}
    raise ValueError("Unknown exam feature.")


EXAM_LABELS = {
    "questions": "Important Questions",
    "mcq": "MCQ Practice",
    "mock": "Mock Test",
    "flashcards": "Flashcards",
    "short": "Short Answer Practice",
    "planner": "Study Planner",
}


@app.route("/api/exam/generate", methods=["POST"])
def exam_generate():
    notes, data, err = get_notes()
    if err:
        return err
    kind = data.get("kind")
    if kind not in ("questions", "mcq", "mock", "flashcards", "short", "planner"):
        return jsonify(error="Unknown exam feature."), 400
    if kind == "questions" and data.get("marks") not in MARK_GUIDE:
        return jsonify(error="Please choose 2, 5 or 10 marks."), 400
    if kind == "planner" and (
        not isinstance(data.get("days"), int)
        or isinstance(data.get("days"), bool)
        or not 1 <= data["days"] <= 30
    ):
        return jsonify(error="Please choose the number of study days."), 400
    def build():
        result = build_exam(kind, notes, data)
        db = get_db()
        db.execute(
            "INSERT INTO exam_items (conversation_id, kind, payload, progress, updated_at) "
            "VALUES (?, ?, ?, NULL, ?) ON CONFLICT(conversation_id, kind) DO UPDATE SET "
            "payload = excluded.payload, progress = NULL, updated_at = excluded.updated_at",
            (g.conversation_id, kind, json.dumps(result), now()),
        )
        db.commit()
        record_activity(f"Exam Preparation: {EXAM_LABELS[kind]}")
        return result

    return run_ai(build)


@app.route("/api/exam/evaluate", methods=["POST"])
def exam_evaluate():
    notes, data, err = get_notes()
    if err:
        return err
    question = _text(data.get("question"))
    answer = _text(data.get("answer"))
    if not question:
        return jsonify(error="Missing question."), 400
    if not answer:
        return jsonify(error="Please type your answer first."), 400

    def build():
        raw = ask_granite(
            "You are a fair examiner. Evaluate the student's answer to the question using only "
            "the notes. Respond with ONLY valid JSON in this exact shape: "
            '{"score": <integer from 0 to 10>, "feedback": "what is right and wrong", '
            '"improvements": "how to improve the answer"}',
            notes,
            extra=f"QUESTION: {question}\n\nSTUDENT ANSWER: {answer[:3000]}",
            max_tokens=800,
        )
        result = parse_json(raw)
        try:
            score = max(0, min(10, round(float(result.get("score")))))
        except (TypeError, ValueError):
            raise ValueError("The AI did not return a valid score. Please try again.")
        feedback = _text(result.get("feedback"))
        if not feedback:
            raise ValueError("The AI did not return feedback. Please try again.")
        record_activity("Short answer evaluated")
        return {"score": score, "feedback": feedback, "improvements": _text(result.get("improvements"))}

    return run_ai(build)


# ---------- Saved conversations, study progress and dashboard ----------
def owned_conversation(conv_id, columns):
    """Fetch a conversation only if it belongs to the logged-in user (columns is a fixed string)."""
    return get_db().execute(
        f"SELECT {columns} FROM conversations WHERE id = ? AND user_id = ?",
        (conv_id, g.user["id"]),
    ).fetchone()


@app.route("/api/conversations")
def list_conversations():
    rows = get_db().execute(
        "SELECT id, filename, created_at FROM conversations WHERE user_id = ? "
        "ORDER BY created_at DESC, rowid DESC",
        (g.user["id"],),
    ).fetchall()
    return jsonify(conversations=[dict(r) for r in rows])


@app.route("/api/conversations/<conv_id>")
def get_conversation(conv_id):
    conv = owned_conversation(
        conv_id, "id, filename, size_bytes, characters, text, summary, created_at"
    )
    if not conv:
        return jsonify(error="Conversation not found."), 404
    db = get_db()
    messages = db.execute(
        "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id", (conv_id,)
    ).fetchall()
    items = db.execute(
        "SELECT kind, payload, progress FROM exam_items WHERE conversation_id = ? ORDER BY updated_at",
        (conv_id,),
    ).fetchall()
    return jsonify(
        doc_id=conv["id"],
        filename=conv["filename"],
        size=conv["size_bytes"],
        characters=conv["characters"],
        truncated=conv["characters"] > MAX_NOTE_CHARS,
        preview=conv["text"][:1500],
        summary=conv["summary"],
        messages=[{"role": m["role"], "text": m["content"]} for m in messages],
        exam=[
            {
                "kind": i["kind"],
                "data": json.loads(i["payload"]),
                "progress": json.loads(i["progress"]) if i["progress"] else None,
            }
            for i in items
        ],
    )


@app.route("/api/conversations/<conv_id>", methods=["DELETE"])
def delete_conversation(conv_id):
    db = get_db()
    cur = db.execute(
        "DELETE FROM conversations WHERE id = ? AND user_id = ?", (conv_id, g.user["id"])
    )
    db.commit()
    if cur.rowcount == 0:
        return jsonify(error="Conversation not found."), 404
    return jsonify(ok=True)


@app.route("/api/conversations/<conv_id>/exam/<kind>", methods=["PUT"])
def save_exam_progress(conv_id, kind):
    if not owned_conversation(conv_id, "id"):
        return jsonify(error="Conversation not found."), 404
    progress = (request.get_json(silent=True) or {}).get("progress")
    encoded = json.dumps(progress)
    if not isinstance(progress, (dict, list)) or len(encoded) > 200_000:
        return jsonify(error="Invalid progress data."), 400
    db = get_db()
    cur = db.execute(
        "UPDATE exam_items SET progress = ?, updated_at = ? WHERE conversation_id = ? AND kind = ?",
        (encoded, now(), conv_id, kind),
    )
    db.commit()
    if cur.rowcount == 0:
        return jsonify(error="Nothing to save yet."), 404
    return jsonify(ok=True)


@app.route("/api/dashboard")
def dashboard():
    db = get_db()
    uid = g.user["id"]
    week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat(timespec="seconds")
    total = db.execute("SELECT COUNT(*) FROM conversations WHERE user_id = ?", (uid,)).fetchone()[0]
    recent_sessions = db.execute(
        "SELECT COUNT(*) FROM conversations WHERE user_id = ? AND updated_at >= ?", (uid, week_ago)
    ).fetchone()[0]
    activities = db.execute("SELECT COUNT(*) FROM activities WHERE user_id = ?", (uid,)).fetchone()[0]
    rows = db.execute(
        "SELECT c.id, c.filename, c.created_at, c.updated_at, "
        "(SELECT a.label FROM activities a WHERE a.conversation_id = c.id ORDER BY a.id DESC LIMIT 1) "
        "AS last_activity FROM conversations c WHERE c.user_id = ? "
        "ORDER BY c.updated_at DESC, c.rowid DESC LIMIT 8",
        (uid,),
    ).fetchall()
    return jsonify(
        total_notes=total,
        recent_sessions=recent_sessions,
        activities=activities,
        recent=[dict(r) for r in rows],
    )


if __name__ == "__main__":
    app.run(debug=True)
