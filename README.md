# Krikbuzz Live 🏏

A mobile-first, real-time cricket match centre. The `demo` match is simulated on the server and broadcasts each delivery over Socket.IO. The app includes ball-by-ball commentary, sign-up/login, predictions, leaderboard, fan chat, chat moderation and Ask the Match.

## Run locally

Requirements: Node.js 20+ and npm.

```bash
git clone <your-repo-url>
cd krikbuzz-live
cp .env.example .env
npm install
npm start
```

Open http://localhost:3000. The demo match starts automatically and emits a delivery every 3 seconds. No API key is needed for the fallback AI responses. For Gemini-powered answers and moderation, set `GEMINI_API_KEY` in `.env`.

## Environment

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000) |
| `JWT_SECRET` | Secret used to sign auth tokens; set a long random value |
| `GEMINI_API_KEY` | Optional Gemini API key |
| `GEMINI_MODEL` | Gemini model (default `gemini-2.0-flash`) |
| `DEMO_INTERVAL_MS` | Simulator interval (default 3000; minimum 1000) |
| `DB_PATH` | Optional SQLite database file path |

Never commit `.env`, API keys, or production secrets.

## Test logins

There are no hard-coded accounts. Create an account from the Sign in button. Passwords must be at least 8 characters. The first account can immediately submit predictions and chat.

## API

- `GET /api/health`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me` (Bearer token)
- `GET /api/matches`
- `GET /api/matches/:id`
- `GET /api/matches/:id/balls`
- `GET /api/matches/:id/commentary`
- `POST /api/predictions` (Bearer token)
- `GET /api/leaderboard`
- `GET /api/chat`
- `POST /api/chat` (Bearer token)
- `POST /api/ask`

Socket.IO events: `match:snapshot`, `ball:new`, `match:reset`, `match:result`, `chat:new`.

## Feature status

- [x] Responsive match centre and live scoreboard
- [x] Server-side `demo` match simulator (3-second interval, automatically resets)
- [x] WebSocket/Socket.IO fan-out and reconnect snapshot
- [x] SQLite persistence for accounts, balls, predictions and chat
- [x] JWT authentication and password hashing
- [x] Prediction submission and leaderboard
- [x] Fan chat with optional LLM moderation
- [x] Ask the match with optional Gemini
- [x] AI fallback when no API key is configured

## AI usage log

Gemini is used for concise match Q&A and chat moderation when `GEMINI_API_KEY` is configured. The Q&A prompt receives the current score and recent deliveries and is instructed not to invent match facts. Moderation asks the model to block abusive, hateful, threatening or sexually explicit chat. Without a key or if the provider fails, the app uses deterministic fallback responses. Review and test model outputs before production use.

## Deployment (Render)

1. Push this repository to a new public GitHub repository.
2. In Render, create **New → Web Service** and connect the repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add `JWT_SECRET` as a secret environment variable. Optionally add `GEMINI_API_KEY`.
6. Add a persistent disk mounted at `/opt/render/project/src/data`; set `DB_PATH=/opt/render/project/src/data/krikbuzz.db`.
7. Deploy and open the public URL in an incognito window. Check `/api/health` and verify the score changes.

Important: the simulator runs inside the web service process. Use a single service instance so multiple replicas do not create competing demo streams. Socket.IO requires WebSocket support. A persistent disk is required for SQLite data to survive redeploys.

## Known limitations / next steps

The simulator is intentionally synthetic and is not a live external cricket feed. Prediction points are currently stored but not settled against match results. Add production-grade email verification, refresh-token rotation, stronger moderation, observability, automated tests and a managed database before scaling to a large audience.
