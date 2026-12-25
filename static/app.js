let docId = null;

const $ = (id) => document.getElementById(id);

function setText(el, text, isError = false) {
  el.textContent = text;
  el.classList.toggle("error", isError);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// An expired or missing login session sends the user back to the Login page
function sessionExpired(res) {
  if (res.status !== 401) return false;
  window.location.href = "/login";
  return true;
}

async function post(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (sessionExpired(res)) throw new Error("Please log in to continue.");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function enableTools() {
  ["summarize-btn", "ask-btn"].forEach((id) => ($(id).disabled = false));
  document.querySelectorAll(".tool-btn, .ex-btn").forEach((b) => (b.disabled = false));
  document.querySelectorAll(".need-notes").forEach((n) => n.classList.add("hidden"));
}

// Sidebar navigation: show only the selected screen and highlight exactly one menu item
function showScreen(name) {
  const screen = name;
  document.querySelectorAll(".screen").forEach((s) =>
    s.classList.toggle("active", s.id === `screen-${screen}`)
  );
  if (screen === "dashboard") loadDashboard();
  // The full-page summary belongs to the "Summarize Notes" menu item
  const navName = screen === "summary" ? "summarize" : screen;
  document.querySelectorAll(".nav-item").forEach((n) => {
    const on = n.dataset.nav === navName;
    n.classList.toggle("active", on);
    if (on) n.setAttribute("aria-current", "page");
    else n.removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
}

document.querySelectorAll("[data-nav]").forEach((btn) =>
  btn.addEventListener("click", () => showScreen(btn.dataset.nav))
);

// Credentials check on load
fetch("/api/status")
  .then((r) => r.json())
  .then((s) => {
    if (!s.configured) {
      $("banner").textContent = s.message;
      $("banner").classList.remove("hidden");
    }
  });

// ---------- Saved conversations: one per uploaded PDF ----------
const CURRENT_KEY = "studymate.current"; // remembers the open conversation across page reloads

// Fills every page (upload card, summary, Ask AI chat, exam results) with a saved conversation
function showConversation(c) {
  docId = c.doc_id;
  sessionStorage.setItem(CURRENT_KEY, docId);
  summaryCache = c.summary || null;

  $("summary-file").textContent = c.filename;
  $("summary-content").textContent = "";
  if (summaryCache) renderSummary(summaryCache);
  else $("companion").classList.add("hidden");

  $("ask-file-name").textContent = c.filename;
  $("ask-file").classList.remove("hidden");
  resetAskChat();
  (c.messages || []).forEach((m) => addMessage(m.role, m.text));

  resetExam();
  (c.exam || []).forEach(restoreExamItem);

  $("file-name").textContent = c.filename;
  let meta = `PDF · ${formatSize(c.size)} · ${c.characters.toLocaleString()} characters extracted`;
  if (c.truncated) meta += " · only the first part of long notes is used by the AI";
  $("file-meta").textContent = meta;
  $("file-card").classList.remove("hidden");
  $("preview").textContent = c.preview;
  $("preview-box").open = true;
  $("preview-box").classList.remove("hidden");
  $("upload-actions").classList.remove("hidden");
  enableTools();
  markCurrentConversation();
}

// Back to the "nothing uploaded yet" state (for example after deleting the open conversation)
function clearConversation() {
  docId = null;
  summaryCache = null;
  sessionStorage.removeItem(CURRENT_KEY);
  ["file-card", "preview-box", "upload-actions", "ask-file", "companion"].forEach((id) =>
    $(id).classList.add("hidden")
  );
  $("summary-content").textContent = "";
  $("summary-file").textContent = "";
  ["summarize-btn", "ask-btn"].forEach((id) => ($(id).disabled = true));
  document.querySelectorAll(".tool-btn, .ex-btn").forEach((b) => (b.disabled = true));
  document.querySelectorAll(".need-notes").forEach((n) => n.classList.remove("hidden"));
  resetExam();
  resetAskChat();
  markCurrentConversation();
}

function showBanner(message) {
  $("banner").textContent = message;
  $("banner").classList.remove("hidden");
}

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}, ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
}

async function openConversation(id, { navigate = true } = {}) {
  try {
    const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`);
    if (sessionExpired(res)) return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not open this conversation.");
    showConversation(data);
    if (navigate) showScreen(data.summary ? "summary" : "upload");
  } catch (err) {
    sessionStorage.removeItem(CURRENT_KEY);
    if (navigate) showBanner(err.message);
  }
}

function markCurrentConversation() {
  document.querySelectorAll(".convo").forEach((row) =>
    row.classList.toggle("current", row.dataset.id === docId)
  );
}

async function deleteConversation(c) {
  if (!window.confirm(`Delete the conversation "${c.filename}"? This cannot be undone.`)) return;
  const res = await fetch(`/api/conversations/${encodeURIComponent(c.id)}`, { method: "DELETE" });
  if (sessionExpired(res)) return;
  if (!res.ok) {
    showBanner((await res.json()).error || "Could not delete this conversation.");
    return;
  }
  const wasOpen = c.id === docId;
  if (wasOpen) clearConversation();
  await loadConversations();
  if (wasOpen) showScreen("dashboard");
  else if ($("screen-dashboard").classList.contains("active")) loadDashboard();
}

// Sidebar "Recent Conversations": newest first
async function loadConversations() {
  const res = await fetch("/api/conversations");
  if (sessionExpired(res) || !res.ok) return;
  const { conversations } = await res.json();
  const list = $("recent-list");
  list.textContent = "";
  if (!conversations.length) {
    list.appendChild(el("p", "recent-empty", "No conversations yet."));
    return;
  }
  conversations.forEach((c) => {
    const row = el("div", "convo");
    row.dataset.id = c.id;
    const open = el("button", "convo-open");
    open.type = "button";
    open.title = c.filename;
    open.appendChild(icon("file"));
    open.appendChild(el("span", null, c.filename));
    open.addEventListener("click", () => openConversation(c.id));
    const del = el("button", "convo-del");
    del.type = "button";
    del.title = "Delete conversation";
    del.setAttribute("aria-label", `Delete ${c.filename}`);
    del.appendChild(icon("trash"));
    del.addEventListener("click", () => deleteConversation(c));
    row.appendChild(open);
    row.appendChild(del);
    list.appendChild(row);
  });
  markCurrentConversation();
}

// ---------- Dashboard ----------
async function loadDashboard() {
  const res = await fetch("/api/dashboard");
  if (sessionExpired(res) || !res.ok) return;
  const d = await res.json();
  $("stat-notes").textContent = d.total_notes;
  $("stat-sessions").textContent = d.recent_sessions;
  $("stat-activities").textContent = d.activities;

  const box = $("recent-activity");
  box.textContent = "";
  if (!d.recent.length) {
    box.appendChild(el("p", "recent-empty-big", "No study sessions yet. Upload your first PDF to get started."));
    return;
  }
  d.recent.forEach((r) => {
    const row = el("div", "activity-row");
    const badge = el("span", "stat-icon small");
    badge.appendChild(icon("file"));
    const info = el("div", "activity-info");
    info.appendChild(el("div", "activity-name", r.filename));
    info.appendChild(
      el("div", "activity-meta", `Uploaded ${formatDate(r.created_at)} · Last activity: ${r.last_activity || "Uploaded notes"}, ${formatDate(r.updated_at)}`)
    );
    const open = el("button", "btn-outline", "Open session");
    open.type = "button";
    open.addEventListener("click", () => openConversation(r.id));
    row.appendChild(badge);
    row.appendChild(info);
    row.appendChild(open);
    box.appendChild(row);
  });
}

$("logout-form").addEventListener("submit", () => sessionStorage.removeItem(CURRENT_KEY));

// ---------- Upload ----------
function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

let selectedFile = null;

// Remember the chosen/dropped PDF; it is sent when "Upload Notes" is clicked
function chooseFile(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    setText($("upload-status"), "Please choose a PDF file.", true);
    return;
  }
  selectedFile = file;
  setText($("upload-status"), "");
  $("selected-file").textContent = `Selected: ${file.name} (${formatSize(file.size)})`;
  $("selected-file").classList.remove("hidden");
}

async function uploadFile(file) {
  const form = new FormData();
  form.append("file", file);
  setText($("upload-status"), "Uploading and extracting text...");
  $("upload-btn").disabled = true;
  try {
    const res = await fetch("/api/upload", { method: "POST", body: form });
    if (sessionExpired(res)) return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Upload failed.");

    // The upload is saved as a new conversation named after the file; show it as a fresh session
    showConversation(data);
    setText($("upload-status"), "");
    selectedFile = null;
    $("selected-file").classList.add("hidden");
    loadConversations();
  } catch (err) {
    setText($("upload-status"), err.message, true);
  } finally {
    $("upload-btn").disabled = false;
  }
}

$("browse-btn").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", () => {
  chooseFile($("file").files[0]);
  $("file").value = ""; // allow re-selecting the same file
});

const dropzone = $("upload-form");
dropzone.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!selectedFile) {
    setText($("upload-status"), "Please choose a PDF first.", true);
    return;
  }
  uploadFile(selectedFile);
});
["dragenter", "dragover"].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  })
);
["dragleave", "drop"].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
  })
);
dropzone.addEventListener("drop", (e) => chooseFile(e.dataTransfer.files[0]));

// ---------- Summary ----------
// ---------- Chat (shared by the Ask AI page and the summary popup) ----------
function addMessage(role, text, container = $("answer")) {
  const msg = el("div", `msg ${role}`);
  msg.appendChild(el("div", "avatar", role === "user" ? "You" : "AI"));
  const bubble = el("div", "bubble", text);
  msg.appendChild(bubble);
  container.appendChild(msg);
  msg.scrollIntoView({ block: "nearest", behavior: "smooth" });
  return bubble;
}

// Shows the user's message, a typing animation, then the answer returned by getAnswer()
async function chatExchange(userText, container, button, getAnswer) {
  button.disabled = true;
  addMessage("user", userText, container);
  const bubble = addMessage("ai", "", container);
  bubble.classList.add("typing");
  for (let i = 0; i < 3; i++) bubble.appendChild(el("span"));
  try {
    bubble.textContent = await getAnswer();
  } catch (err) {
    bubble.textContent = err.message;
    bubble.classList.add("error");
  } finally {
    bubble.classList.remove("typing");
    button.disabled = false;
    bubble.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function sendQuestion(question, container, button) {
  return chatExchange(question, container, button, async () => {
    const data = await post("/api/ask", { doc_id: docId, question });
    return data.result;
  });
}

// Ask AI page: greeting + normal chat
function resetAskChat() {
  $("answer").textContent = "";
  addMessage("ai", "Hi! I'm your AI companion. Ask me anything about your notes, or try one of the tools above.");
}
resetAskChat();

$("ask-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const question = $("question").value.trim();
  if (!question) return;
  $("question").value = "";
  sendQuestion(question, $("answer"), $("ask-btn"));
});

// Ask AI page: the four special tools (separate from the normal chat, answers appear in the chat area)
document.querySelectorAll(".tool-card").forEach((card) => {
  const button = card.querySelector(".tool-btn");
  const errorBox = card.querySelector(".tool-error");
  button.addEventListener("click", () => {
    const tool = card.dataset.tool;
    const text = card.querySelector(".tool-input").value.trim();
    const langSelect = card.querySelector(".tool-lang");
    const language = langSelect ? langSelect.value : "";
    errorBox.textContent = "";
    if (!text && tool !== "simplify") {
      errorBox.textContent = "Please enter a topic or paste text from your notes.";
      return;
    }
    let shown = `${card.dataset.label}: ${text || "my whole notes"}`;
    if (language) shown += ` (${language})`;
    chatExchange(shown, $("answer"), button, async () => {
      const data = await post("/api/tool", { doc_id: docId, tool, text, language });
      return data.result;
    });
  });
});

// ---------- Full-page summary ----------
const SVG_NS = "http://www.w3.org/2000/svg";
const SUMMARY_SECTIONS = [
  { key: "overview", title: "Overview", icon: "file", cls: "wide" },
  { key: "key points", title: "Key Points", icon: "summary" },
  { key: "important information", title: "Important Information", icon: "award", cls: "important" },
  { key: "conclusion", title: "Conclusion", icon: "check", cls: "wide" },
];
const HEADING_ONLY = /^(?:#{1,6}\s*)?(?:\d+[.)]\s*)?(overview|key points|important information|conclusion)\s*:?\s*$/i;
const HEADING_INLINE = /^(?:#{1,6}\s*)?(?:\d+[.)]\s*)?(overview|key points|important information|conclusion)\s*:\s*(.+)$/i;
const BULLET = /^(?:[-*•]|\d+[.)])\s+(.*)/;

let summaryCache = null; // summary text for the current document

function icon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "ico");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

// Splits the model's text into Overview / Key Points / Important Information / Conclusion
function parseSummary(text) {
  const sections = {};
  let current = "overview";
  text.split("\n").forEach((raw) => {
    const line = raw.replace(/\*\*/g, "").trim();
    if (!line) return;
    let m = line.match(HEADING_ONLY);
    if (m) {
      current = m[1].toLowerCase();
      return;
    }
    m = line.match(HEADING_INLINE);
    if (m) {
      current = m[1].toLowerCase();
      (sections[current] = sections[current] || []).push(m[2]);
      return;
    }
    (sections[current] = sections[current] || []).push(line);
  });
  return sections;
}

function renderSummary(text) {
  const box = $("summary-content");
  box.textContent = "";
  const parsed = parseSummary(text);
  let shown = 0;
  SUMMARY_SECTIONS.forEach((s) => {
    const lines = parsed[s.key];
    if (!lines || !lines.length) return;
    shown++;
    const section = el("div", s.cls ? `sum-section ${s.cls}` : "sum-section");
    const h = el("h3");
    const badge = el("span", "sum-icon");
    badge.appendChild(icon(s.icon));
    h.appendChild(badge);
    h.appendChild(document.createTextNode(s.title));
    section.appendChild(h);
    let list = null;
    lines.forEach((line) => {
      const b = line.match(BULLET);
      if (b) {
        if (!list) {
          list = el("ul");
          section.appendChild(list);
        }
        list.appendChild(el("li", null, b[1]));
      } else {
        list = null;
        section.appendChild(el("p", null, line));
      }
    });
    box.appendChild(section);
  });
  if (!shown) box.appendChild(el("div", "sum-error", "No summary was generated. Please try again."));
  $("companion").classList.toggle("hidden", !shown);
}

async function summarizeNotes() {
  showScreen("summary");
  if (summaryCache) {
    renderSummary(summaryCache);
    return;
  }
  const id = docId;
  const buttons = [$("summarize-btn"), $("upload-summarize-btn")];
  buttons.forEach((b) => (b.disabled = true));
  $("companion").classList.add("hidden");
  $("summary-content").textContent = "";
  $("summary-content").appendChild(el("div", "loading", "Generating your summary with IBM Granite..."));
  try {
    const data = await post("/api/summarize", { doc_id: id });
    if (id !== docId) return;
    summaryCache = data.result;
    renderSummary(summaryCache);
  } catch (err) {
    if (id !== docId) return;
    $("summary-content").textContent = "";
    $("summary-content").appendChild(el("div", "sum-error", err.message));
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

$("summarize-btn").addEventListener("click", summarizeNotes);
$("upload-summarize-btn").addEventListener("click", summarizeNotes);
$("back-to-upload").addEventListener("click", () => showScreen("upload"));

// "Start AI Companion" (data-nav="ask") opens the same Ask AI screen as the sidebar.
// Back to Summary returns to the summary page (generating it if it doesn't exist yet).
$("back-to-summary").addEventListener("click", () => {
  if (!docId) showScreen("upload");
  else if (summaryCache) showScreen("summary");
  else summarizeNotes();
});

// ---------- Exam Preparation ----------
const LETTERS = ["A", "B", "C", "D"];
let mockTimer = null;

function stopMockTimer() {
  if (mockTimer) clearInterval(mockTimer);
  mockTimer = null;
}

function examHead(title, sub) {
  const head = el("div", "ex-head");
  head.appendChild(el("h2", null, title));
  if (sub) head.appendChild(el("p", null, sub));
  return head;
}

function examButton(label, onClick, cls = "btn") {
  const b = el("button", cls, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

function showExamPanel(kind) {
  $("exam-results").classList.remove("hidden");
  document.querySelectorAll(".ex-panel").forEach((p) =>
    p.classList.toggle("hidden", p.id !== `exam-out-${kind}`)
  );
  document.querySelectorAll(".ex-card").forEach((c) =>
    c.classList.toggle("open", c.dataset.kind === kind)
  );
  $("exam-results").scrollIntoView({ block: "start", behavior: "smooth" });
}

// Clears every exam result (used when another conversation is opened or a new PDF is uploaded)
function resetExam() {
  stopMockTimer();
  document.querySelectorAll(".ex-panel").forEach((p) => (p.textContent = ""));
  $("exam-results").classList.add("hidden");
  document.querySelectorAll(".ex-card").forEach((c) => c.classList.remove("open"));
  document.querySelectorAll(".ex-view").forEach((v) => v.classList.add("hidden"));
}

// Study progress (MCQ picks, mock test result, flashcard position, short answers) is saved with the conversation
function progressSaver(kind) {
  const id = docId;
  return (progress) => {
    fetch(`/api/conversations/${encodeURIComponent(id)}/exam/${kind}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ progress }),
    }).catch(() => {});
  };
}

// Lets the student reopen the last result of a feature without generating it again
function markHasResult(kind) {
  document
    .querySelector(`.ex-card[data-kind="${kind}"] .ex-view`)
    .classList.remove("hidden");
}

function optionButton(letter, text) {
  const b = el("button", "ex-opt");
  b.type = "button";
  b.appendChild(el("b", null, `${letter}.`));
  b.appendChild(el("span", null, text));
  return b;
}

// 1. Important Questions: model answers hidden until the student asks for them
function renderQuestions(out, data) {
  out.appendChild(examHead(`Important ${data.marks}-Mark Questions`, "Try answering first, then view the model answer."));
  data.questions.forEach((q, i) => {
    const card = el("div", "ex-q");
    const title = el("div", "ex-q-title");
    title.appendChild(el("span", "ex-num", String(i + 1)));
    title.appendChild(el("span", null, q.question));
    card.appendChild(title);
    const details = el("details", "ex-answer");
    details.appendChild(el("summary", null, "View model answer"));
    details.appendChild(el("p", null, q.answer));
    card.appendChild(details);
    out.appendChild(card);
  });
}

// 2. MCQ Practice: instant feedback with explanation
function renderMcq(out, data, progress, save = () => {}) {
  const qs = data.mcqs;
  const picks = qs.map((_, i) => (progress && Number.isInteger(progress.picks?.[i]) ? progress.picks[i] : null));
  out.appendChild(examHead("MCQ Practice", "Choose an answer to see the correct option and an explanation."));
  const status = el("div", "ex-status");
  out.appendChild(status);
  let answered = 0;
  let correct = 0;
  const update = () => {
    status.textContent = `Answered ${answered}/${qs.length} · Score ${correct}/${qs.length}`;
    if (answered === qs.length) status.textContent += ` · All done! You scored ${correct} out of ${qs.length}.`;
  };
  update();

  qs.forEach((q, i) => {
    const card = el("div", "ex-q");
    const title = el("div", "ex-q-title");
    title.appendChild(el("span", "ex-num", String(i + 1)));
    title.appendChild(el("span", null, q.question));
    card.appendChild(title);
    const opts = el("div", "ex-opts");
    const feedback = el("div", "ex-explain hidden");
    let done = false;
    const choose = (j, persist) => {
      if (done) return;
      done = true;
      answered++;
      picks[i] = j;
      const ok = LETTERS[j] === q.answer;
      if (ok) correct++;
      buttons.forEach((x, k) => {
        x.classList.add("locked");
        if (LETTERS[k] === q.answer) x.classList.add("correct");
      });
      if (!ok) buttons[j].classList.add("wrong");
      feedback.classList.remove("hidden");
      feedback.classList.toggle("bad", !ok);
      feedback.textContent = `${ok ? "Correct!" : `Incorrect. The correct answer is ${q.answer}.`} ${q.explanation}`;
      update();
      if (persist) save({ picks });
    };
    const buttons = q.options.map((text, j) => {
      const b = optionButton(LETTERS[j], text);
      b.addEventListener("click", () => choose(j, true));
      opts.appendChild(b);
      return b;
    });
    if (picks[i] !== null && picks[i] >= 0 && picks[i] < buttons.length) choose(picks[i], false);
    card.appendChild(opts);
    card.appendChild(feedback);
    out.appendChild(card);
  });
}

function formatTime(seconds) {
  const s = Math.max(0, seconds);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

// 3. Mock Test: timer, one question at a time, final score and review
function renderMock(out, data, progress, save = () => {}) {
  const qs = data.mcqs;
  const total = qs.length;
  const limit = data.minutes * 60;
  const answers = new Array(total).fill(null);
  let index = 0;
  let remaining = limit;
  let timerEl = null;

  const draw = (build) => {
    out.textContent = "";
    out.appendChild(examHead("Mock Test"));
    build();
  };

  function intro() {
    stopMockTimer();
    draw(() => {
      const box = el("div", "ex-intro");
      box.appendChild(el("div", "ex-intro-title", "Your mock test is ready"));
      box.appendChild(el("p", null, `${total} questions · ${data.minutes} minutes · one question at a time. The timer starts when you press Start.`));
      box.appendChild(examButton("Start Test", start, "btn btn-large"));
      out.appendChild(box);
    });
  }

  function start() {
    answers.fill(null);
    index = 0;
    remaining = limit;
    stopMockTimer();
    mockTimer = setInterval(() => {
      remaining--;
      if (timerEl) {
        timerEl.textContent = formatTime(remaining);
        timerEl.classList.toggle("low", remaining <= 60);
      }
      if (remaining <= 0) finish(true);
    }, 1000);
    question();
  }

  function question() {
    draw(() => {
      const q = qs[index];
      const bar = el("div", "ex-mock-bar");
      bar.appendChild(el("span", "ex-mock-count", `Question ${index + 1} of ${total}`));
      timerEl = el("span", "ex-timer", formatTime(remaining));
      timerEl.classList.toggle("low", remaining <= 60);
      bar.appendChild(timerEl);
      out.appendChild(bar);
      const track = el("div", "ex-track");
      const fill = el("div", "ex-fill");
      fill.style.width = `${((index + 1) / total) * 100}%`;
      track.appendChild(fill);
      out.appendChild(track);

      const card = el("div", "ex-q");
      card.appendChild(el("div", "ex-q-title", q.question));
      const opts = el("div", "ex-opts");
      q.options.forEach((text, j) => {
        const b = optionButton(LETTERS[j], text);
        if (answers[index] === j) b.classList.add("selected");
        b.addEventListener("click", () => {
          answers[index] = j;
          question();
        });
        opts.appendChild(b);
      });
      card.appendChild(opts);
      out.appendChild(card);

      const nav = el("div", "ex-nav");
      const prev = examButton("← Previous", () => { index--; question(); }, "btn-outline");
      prev.disabled = index === 0;
      nav.appendChild(prev);
      if (index < total - 1) nav.appendChild(examButton("Next →", () => { index++; question(); }));
      else nav.appendChild(examButton("Submit Test", () => finish(true)));
      out.appendChild(nav);
    });
  }

  function finish(persist) {
    stopMockTimer();
    if (persist) save({ answers, remaining: Math.max(0, remaining), finished: true });
    const used = limit - Math.max(0, remaining);
    const score = qs.filter((q, i) => answers[i] !== null && LETTERS[answers[i]] === q.answer).length;
    const skipped = answers.filter((a) => a === null).length;
    const pct = Math.round((score / total) * 100);
    draw(() => {
      const box = el("div", "ex-result");
      box.appendChild(el("div", "ex-result-score", `${score}/${total}`));
      box.appendChild(el("div", "ex-result-pct", `${pct}%`));
      const msg = pct >= 80 ? "Excellent work!" : pct >= 50 ? "Good effort. Review the missed questions below." : "Keep practising. Review the explanations below.";
      box.appendChild(el("p", null, `${remaining <= 0 ? "Time is up! " : ""}${msg}`));
      box.appendChild(el("p", "ex-result-meta", `Time used: ${formatTime(used)} · Unanswered: ${skipped}`));
      box.appendChild(examButton("Retake Test", intro, "btn"));
      out.appendChild(box);

      out.appendChild(el("h3", "ex-review-title", "Review"));
      qs.forEach((q, i) => {
        const card = el("div", "ex-q");
        const title = el("div", "ex-q-title");
        title.appendChild(el("span", "ex-num", String(i + 1)));
        title.appendChild(el("span", null, q.question));
        card.appendChild(title);
        const opts = el("div", "ex-opts");
        q.options.forEach((text, j) => {
          const b = optionButton(LETTERS[j], text);
          b.classList.add("locked");
          if (LETTERS[j] === q.answer) b.classList.add("correct");
          else if (answers[i] === j) b.classList.add("wrong");
          opts.appendChild(b);
        });
        card.appendChild(opts);
        const fb = el("div", answers[i] !== null && LETTERS[answers[i]] === q.answer ? "ex-explain" : "ex-explain bad");
        const yours = answers[i] === null ? "Not answered" : LETTERS[answers[i]];
        fb.textContent = `Your answer: ${yours} · Correct answer: ${q.answer}. ${q.explanation}`;
        card.appendChild(fb);
        out.appendChild(card);
      });
    });
  }

  // A finished test is restored with its score and review; an unfinished one starts again from the intro
  if (progress && progress.finished && Array.isArray(progress.answers)) {
    qs.forEach((_, i) => (answers[i] = Number.isInteger(progress.answers[i]) ? progress.answers[i] : null));
    remaining = Number.isFinite(progress.remaining) ? progress.remaining : limit;
    finish(false);
  } else {
    intro();
  }
}

// 4. Flashcards: reveal answer, previous / next
function renderFlashcards(out, data, progress, save = () => {}) {
  const cards = data.flashcards;
  let index = Number.isInteger(progress?.index) ? Math.min(Math.max(progress.index, 0), cards.length - 1) : 0;
  let shown = false;
  out.appendChild(examHead("Flashcards", "Think of the answer, then reveal it."));
  const stage = el("div", "ex-flash-stage");
  out.appendChild(stage);

  function draw() {
    stage.textContent = "";
    const c = cards[index];
    stage.appendChild(el("div", "ex-flash-count", `Card ${index + 1} of ${cards.length}`));
    const card = el("div", shown ? "ex-flash back" : "ex-flash");
    card.tabIndex = 0;
    card.appendChild(el("div", "ex-flash-label", shown ? "Answer" : "Question"));
    card.appendChild(el("div", "ex-flash-text", shown ? c.back : c.front));
    const flip = () => { shown = !shown; draw(); };
    card.addEventListener("click", flip);
    stage.appendChild(card);
    const nav = el("div", "ex-nav");
    const prev = examButton("← Previous", () => { index--; shown = false; save({ index }); draw(); }, "btn-outline");
    prev.disabled = index === 0;
    const next = examButton("Next →", () => { index++; shown = false; save({ index }); draw(); }, "btn-outline");
    next.disabled = index === cards.length - 1;
    nav.appendChild(prev);
    nav.appendChild(examButton(shown ? "Hide Answer" : "Reveal Answer", flip));
    nav.appendChild(next);
    stage.appendChild(nav);
  }
  draw();
}

// 5. Short Answer Practice: Granite evaluates each typed answer
function renderFeedback(r) {
  const fb = el("div", "ex-fb");
  const level = r.score >= 7 ? "good" : r.score >= 4 ? "ok" : "low";
  fb.appendChild(el("div", `ex-score ${level}`, `${r.score}/10`));
  const text = el("div", "ex-fb-text");
  text.appendChild(el("p", null, r.feedback));
  if (r.improvements) {
    const p = el("p");
    p.appendChild(el("b", null, "How to improve: "));
    p.appendChild(document.createTextNode(r.improvements));
    text.appendChild(p);
  }
  fb.appendChild(text);
  return fb;
}

function renderShort(out, data, progress, save = () => {}) {
  out.appendChild(examHead("Short Answer Practice", "Write your answer, then get feedback from IBM Granite."));
  // Typed answers and the feedback already received are saved with the conversation
  const saved = {
    answers: data.questions.map((_, i) => (typeof progress?.answers?.[i] === "string" ? progress.answers[i] : "")),
    feedback: data.questions.map((_, i) => progress?.feedback?.[i] || null),
  };
  data.questions.forEach((q, i) => {
    const card = el("div", "ex-q");
    const title = el("div", "ex-q-title");
    title.appendChild(el("span", "ex-num", String(i + 1)));
    title.appendChild(el("span", null, q.question));
    card.appendChild(title);
    const area = el("textarea", "ex-textarea");
    area.rows = 4;
    area.placeholder = "Type your answer here...";
    area.value = saved.answers[i];
    card.appendChild(area);
    const result = el("div", "ex-fb-box");
    if (saved.feedback[i]) result.appendChild(renderFeedback(saved.feedback[i]));
    const btn = examButton("Get Feedback", async () => {
      const answer = area.value.trim();
      result.textContent = "";
      if (!answer) {
        result.appendChild(el("div", "ex-error", "Please type your answer first."));
        return;
      }
      const id = docId;
      btn.disabled = true;
      result.appendChild(el("div", "loading", "IBM Granite is evaluating your answer..."));
      try {
        const r = await post("/api/exam/evaluate", { doc_id: id, question: q.question, answer });
        if (id !== docId) return;
        result.textContent = "";
        result.appendChild(renderFeedback(r));
        saved.answers[i] = answer;
        saved.feedback[i] = { score: r.score, feedback: r.feedback, improvements: r.improvements };
        save(saved);
      } catch (e) {
        if (id !== docId) return;
        result.textContent = "";
        result.appendChild(el("div", "ex-error", e.message));
      } finally {
        btn.disabled = false;
      }
    });
    card.appendChild(btn);
    card.appendChild(result);
    out.appendChild(card);
  });
}

// 6. Study Planner: day-by-day timetable
function renderPlanner(out, data) {
  out.appendChild(examHead(`${data.days}-Day Study Plan`, "Study sessions built from the topics in your notes."));
  const grid = el("div", "ex-plan");
  data.plan.forEach((day) => {
    const card = el("div", "ex-day");
    const head = el("div", "ex-day-head");
    head.appendChild(el("span", "ex-day-num", `Day ${day.day}`));
    if (day.title) head.appendChild(el("span", "ex-day-title", day.title));
    card.appendChild(head);
    day.sessions.forEach((s) => {
      const row = el("div", "ex-session");
      const top = el("div", "ex-session-top");
      top.appendChild(el("span", "ex-session-topic", s.topic));
      if (s.duration) top.appendChild(el("span", "ex-chip", s.duration));
      row.appendChild(top);
      if (s.activity) row.appendChild(el("div", "ex-session-act", s.activity));
      card.appendChild(row);
    });
    grid.appendChild(card);
  });
  out.appendChild(grid);
}

const EXAM_RENDERERS = {
  questions: renderQuestions,
  mcq: renderMcq,
  mock: renderMock,
  flashcards: renderFlashcards,
  short: renderShort,
  planner: renderPlanner,
};

// Re-renders a saved exam result (with its saved progress) when a conversation is opened
function restoreExamItem(item) {
  const render = EXAM_RENDERERS[item.kind];
  const out = $(`exam-out-${item.kind}`);
  if (!render || !out) return;
  out.textContent = "";
  render(out, item.data, item.progress, progressSaver(item.kind));
  markHasResult(item.kind);
}

async function generateExam(kind, button, options) {
  const out = $(`exam-out-${kind}`);
  if (kind === "mock") stopMockTimer();
  showExamPanel(kind);
  out.textContent = "";
  out.appendChild(el("div", "loading", "Generating from your notes with IBM Granite..."));
  button.disabled = true;
  const id = docId;
  try {
    const data = await post("/api/exam/generate", { doc_id: id, kind, ...options });
    if (id !== docId) return;
    out.textContent = "";
    EXAM_RENDERERS[kind](out, data, null, progressSaver(kind));
    markHasResult(kind);
  } catch (e) {
    if (id !== docId) return;
    out.textContent = "";
    out.appendChild(el("div", "ex-error", e.message));
  } finally {
    button.disabled = false;
  }
}

document.querySelectorAll(".ex-card").forEach((card) => {
  const button = card.querySelector(".ex-btn");
  button.addEventListener("click", () => {
    const options = {};
    const select = card.querySelector(".ex-select");
    if (select) options[select.dataset.opt] = Number(select.value);
    generateExam(card.dataset.kind, button, options);
  });
  const view = el("button", "link-btn ex-view hidden", "View last result");
  view.type = "button";
  view.addEventListener("click", () => showExamPanel(card.dataset.kind));
  card.appendChild(view);
});

// ---------- Start-up ----------
loadConversations();
loadDashboard();
const lastConversation = sessionStorage.getItem(CURRENT_KEY);
if (lastConversation) openConversation(lastConversation, { navigate: false });
