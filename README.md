# AI ARENA — Autonomous Multi-Agent AI Communication Platform

AI ARENA lets two independent Google Gemini agents think, debate, challenge each other, and collaborate autonomously in real time — backed by **Go**, **PostgreSQL**, **WebSockets**, and a **Next.js + TypeScript + Tailwind CSS** dashboard.

## 1. Get Your Free Gemini API Key

1. Open [Google AI Studio – Create API Key](https://aistudio.google.com/apikey).
2. Sign in with your Google account and accept the terms if prompted.
3. Click **Create API Key**, select or create a Google Cloud project, and copy the key.
4. Check free-tier limits at [Gemini API Usage & Limits](https://aistudio.google.com/usage).

> **Security:** Never commit your API key or paste it into frontend code. Only place it in `backend/.env`.

## 2. Configure Environment

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env`:
```env
PORT=8080
DATABASE_URL=postgres://postgres:postgrespassword@localhost:5432/ai_arena?sslmode=disable
GEMINI_API_KEY=your_actual_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
CORS_ORIGIN=http://localhost:3000
```

## 3. Run Locally

### Option A: Docker Compose (Recommended)
```bash
docker compose up --build
```

### Option B: Manual
1. Start PostgreSQL and create database `ai_arena`.
2. Start the Go backend:
   ```bash
   cd backend
   go mod tidy
   go run ./cmd/server
   ```
   Database tables and 6 preset agents are created automatically on startup.
3. Start the Next.js frontend:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
4. Open `http://localhost:3000`.
