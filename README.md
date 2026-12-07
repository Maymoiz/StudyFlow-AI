# StudyFlow AI

An AI-powered study platform that brings notes, flashcards, quizzes, study planning and an AI tutor into one place, with XP, streaks and achievements to keep you coming back.

**Live app:** https://moisha-studyflow-ai-7ec1f.web.app/

---

## Features

**Study tools**
- **Notes**: synced to Firestore, with tags, pinning and a sidebar for quick navigation
- **Subjects**: organise notes, flashcards and plans by subject
- **Flashcards**: SM-2 spaced repetition so you review cards right before you forget them
- **Interactive quizzes**: per-question grading, with an explanation of the correct answer for every question
- **Document upload**: bring in PDF, DOCX and other formats as study material
- **Pomodoro timer**: floating widget that stays with you across pages and awards XP for focus sessions

**AI features**
- **AI Tutor**: chat with a tutor about your subjects and material
- **AI Study Plan generator**: turn your subjects and deadlines into a structured plan

**Motivation**
- XP, levels, daily streaks, achievements and a leaderboard

**Account**
- Google sign-in with persistent sessions

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React + TypeScript (Vite) |
| Hosting | Firebase Hosting |
| Auth | Firebase Authentication (Google sign-in) |
| Database | Cloud Firestore |
| AI backend | Supabase Edge Functions (Deno) |
| Inference | LLM provider APIs (Groq, Cerebras, Gemini) |

---

## Architecture

```
┌────────────────────┐        ┌──────────────────────────┐
│  React + TS (Vite) │───────▶│ Supabase Edge Functions  │───▶ LLM provider
│  Firebase Hosting  │  HTTPS │ (Deno): tutor, search,   │
└─────────┬──────────┘        │ study plan, quiz, upload │
          │                   └──────────────────────────┘
          ▼
┌────────────────────┐
│ Firebase Auth      │
│ Cloud Firestore    │
└────────────────────┘
```

**Firestore collections:** `subjects`, `notes`, `flashcards`, `gamification`, `pomodoroSessions`, `studyPlans`

**Frontend conventions**
- `config.ts` holds all API base URLs in one place
- `useGamification` hook handles XP, levels, streaks and achievements
- `usePomodoro` context provider powers the timer and its floating widget

---

## Project Structure

```
StudyFlow-AI/
├── frontend/            # React + TypeScript app (Vite)
├── backend/utils/       # Shared backend helpers
├── supabase/            # Edge Functions (Deno)
├── .github/workflows/   # CI
├── firebase.json        # Hosting configuration
├── firestore.rules      # Firestore security rules
└── .firebaserc          # Firebase project alias
```

---

## Getting Started

### Prerequisites

- Node.js 18+
- A Firebase project (Auth, Firestore and Hosting enabled)
- A Supabase project
- [Supabase CLI](https://supabase.com/docs/guides/cli) and Docker (for deploying Edge Functions)
- An API key for at least one LLM provider (Groq, Cerebras or Gemini)

### 1. Clone

```bash
git clone https://github.com/Maymoiz/StudyFlow-AI.git
cd StudyFlow-AI
```

### 2. Run the frontend

```bash
cd frontend
npm install
npm run dev
```

Create a `frontend/.env` with your Firebase web config and Supabase function URL (see `config.ts` for the values it reads):

```env
VITE_FIREBASE_API_KEY=your_key
VITE_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
VITE_SUPABASE_FUNCTIONS_URL=https://<project-ref>.supabase.co/functions/v1
```

### 3. Deploy the AI backend

```bash
supabase login
supabase link --project-ref <your-project-ref>

# Set provider keys as secrets (never commit these)
supabase secrets set GROQ_API_KEY=your_key

supabase functions deploy
```

### 4. Deploy the frontend and rules

```bash
cd frontend && npm run build && cd ..
firebase deploy --only hosting,firestore:rules
```

---

## Security

- API keys for LLM providers live only in Supabase secrets, never in the frontend
- Firestore access is controlled by `firestore.rules`
- Do not commit `.env` files or service credentials

---

## Roadmap

- [ ] More stable LLM backend with a formal provider fallback chain
- [ ] Richer analytics on study habits
- [ ] Collaborative study groups

---

## Contributing

Issues and pull requests are welcome. For larger changes, please open an issue first to discuss what you would like to change.

---

## Author

Built by [Moisha Ndlovu](https://github.com/Maymoiz).
