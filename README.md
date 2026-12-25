# StudyMate AI – Your Intelligent Study Companion

A simple Flask web app that uses IBM Granite (via watsonx.ai) to help you study from your own PDF notes.

## Features
- Register and log in (passwords are hashed; login uses Flask sessions). Each user sees only their own data
- Dashboard with study overview, quick access and recent activity
- Recent Conversations in the sidebar: every uploaded PDF is saved as a conversation (PDF, extracted text, summary, Ask AI chat, exam results and progress) that you can reopen or delete
- Upload PDF notes (drag & drop or Choose PDF) and extract their text
- Summarize notes into Overview, Key Points, Important Information and Conclusion, with an "AI Companion" chat
- Ask AI: chat with your notes, plus tools to explain a topic, give real-life examples, simplify your notes, or translate an explanation (Hindi, Kannada, Tamil, Telugu, Malayalam, Marathi, Bengali, Spanish, French, German)
- Exam Preparation workspace: important 2/5/10-mark questions, MCQ practice with explanations, a timed mock test with score, flashcards, short-answer practice evaluated by IBM Granite, and a day-by-day study planner

## Setup (Windows PowerShell)

Run these from the project folder:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

If PowerShell blocks activation, run once:
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

Then open `.env` and fill in:

| Variable | Description |
|---|---|
| `WATSONX_API_KEY` | Your IBM Cloud API key |
| `WATSONX_PROJECT_ID` | Your watsonx.ai project ID |
| `WATSONX_URL` | Region endpoint (default `https://us-south.ml.cloud.ibm.com`) |
| `WATSONX_MODEL_ID` | Granite model (default `ibm/granite-3-8b-instruct`) |
| `FLASK_SECRET_KEY` | Optional. Signs login sessions. If empty, a random key is created in `instance/` |

Credentials are read from environment variables / `.env`. `.env` is git-ignored, so never commit it.
If credentials are missing, the app shows a clear message on the page.

## Run

```powershell
python app.py
```

Open http://127.0.0.1:5000 in your browser. You will see the Login page: click **Register** to create an account, then log in.

Your data is stored in a local SQLite database at `instance/studymate.db` (created automatically, git-ignored), so your study history survives logout and server restarts. Logging out only ends your session; it never deletes saved conversations.

## Notes
- Only text-based PDFs are supported (scanned/image PDFs have no extractable text).
- Very long notes are truncated to roughly the first 12,000 characters when sent to the AI.
- Uploaded PDFs and their text are stored in the local database, linked to your account. Deleting a conversation removes its PDF, text, chat and exam data.
---

## 🖥️ Project Screenshots

### 🔐 Login Page
![Login](screenshots/login.png)

### 📊 Dashboard
![Dashboard](screenshots/Dashboard.png)

### 📤 Upload Notes
![Upload Notes](screenshots/upload.png)

### 📝 Summarize Notes
![Summary](screenshots/summary.png)

### 🤖 Ask AI
![Ask AI](screenshots/askai.png)

### 🎯 Exam Preparation
![Exam Preparation](screenshots/exam.png)

---
