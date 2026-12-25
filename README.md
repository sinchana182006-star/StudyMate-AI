# 🚀 StudyMate AI
### Your Intelligent Study Companion

**Turn your PDF notes into summaries, explanations and exam preparation with IBM Granite AI.**

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11-blue?logo=python" />
  <img src="https://img.shields.io/badge/Flask-Web%20App-black?logo=flask" />
  <img src="https://img.shields.io/badge/AI-IBM%20Granite-1261FE" />
  <img src="https://img.shields.io/badge/Database-SQLite-green" />
</p>

<p align="center">
  <a href="#-features">Features</a> •
  <a href="#-screenshots">Screenshots</a> •
  <a href="#-technology-stack">Technology</a> •
  <a href="#-installation-and-setup">Setup</a>
</p>

---

## 💡 About the Project

StudyMate AI is an intelligent study companion built using Flask and IBM Granite through watsonx.ai.

It helps students learn more effectively by converting their own PDF notes into summaries, answering questions, generating exam questions and supporting interactive exam practice.

## ✨ Features

| Feature | Description |
|---|---|
| 🔐 User Authentication | Secure registration and login with password hashing |
| 📊 Dashboard | Study overview, quick access and recent activity |
| 📚 Recent Conversations | Reopen or delete saved study sessions |
| 📤 PDF Upload | Upload PDF notes and extract text |
| 📝 AI Summarization | Generate overview, key points, important information and conclusion |
| 🤖 Ask AI | Ask questions, simplify topics and get real-life examples |
| 🌐 Translation | Get explanations in multiple Indian and international languages |
| 🎯 Exam Preparation | Generate 2, 5 and 10-mark questions |
| 🧠 MCQ Practice | Practice multiple-choice questions with explanations |
| ⏱️ Mock Test | Take timed tests and view scores |
| 🃏 Flashcards | Learn using question-and-answer cards |
| 📅 Study Planner | Create a day-by-day study plan |

## 🖥️ Screenshots

### 🔐 Login Page
![Login Page](screenshots/login.png)

### 📊 Dashboard
![Dashboard](screenshots/Dashboard.png)

### 📤 Upload Notes
![Upload Notes](screenshots/upload.png)

### 📝 Summarize Notes
![Summarize Notes](screenshots/summary.png)

### 🤖 Ask AI
![Ask AI](screenshots/askai.png)

### 🎯 Exam Preparation
![Exam Preparation](screenshots/exam.png)

## 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| Python | Backend programming |
| Flask | Web application framework |
| IBM Granite | AI-powered study assistance |
| IBM watsonx.ai | AI model access |
| HTML, CSS, JavaScript | Frontend development |
| SQLite | Database |
| PyPDF | PDF text extraction |

## ⚙️ Installation and Setup

### 1. Clone the repository

```powershell
git clone https://github.com/sinchana182006-star/StudyMate-AI.git
cd StudyMate-AI
```

### 2. Create and activate virtual environment

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

### 3. Install dependencies

```powershell
pip install -r requirements.txt
```

### 4. Configure environment variables

```powershell
Copy-Item .env.example .env
```

Open `.env` and configure:

| Variable | Description |
|---|---|
| `WATSONX_API_KEY` | IBM Cloud API key |
| `WATSONX_PROJECT_ID` | watsonx.ai project ID |
| `WATSONX_URL` | IBM watsonx.ai region endpoint |
| `WATSONX_MODEL_ID` | Granite model ID |
| `FLASK_SECRET_KEY` | Flask session secret |

**Never upload your actual `.env` file or API keys to GitHub.**

### 5. Run the application

```powershell
python app.py
```

Open your browser:

http://127.0.0.1:5000

Register an account and log in to start learning!

## 🔒 Data and Privacy

- Passwords are securely hashed.
- Each user can access only their own study data.
- Study conversations are stored in a local SQLite database.
- Logging out does not delete saved conversations.
- Deleting a conversation removes its associated study data.

## 📝 Notes

- Supports text-based PDFs.
- Scanned/image-only PDFs may not have extractable text.
- Very long notes are truncated to approximately 12,000 characters when sent to the AI.

---

## 🎓 Project Information

**Project Name:** StudyMate AI – Your Intelligent Study Companion

**Problem Statement:** Smart Study Generator Agent – Problem Statement 13

**AI Technology:** IBM Granite through watsonx.ai

---

<p align="center">
  <b>📚 Learn Smarter. Prepare Better. Achieve More.</b>
  <br>
  Made with ❤️ using Python and IBM Granite
</p>
