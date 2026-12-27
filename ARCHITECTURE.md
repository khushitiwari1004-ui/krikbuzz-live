# Krikbuzz Live — Architecture

## System diagram

```text
                 Browser (mobile-first)
       ┌──────────────────────────────────────┐
       │ Scoreboard · Ball feed · Ask · Chat  │
       │ Predictions · Leaderboard            │
       └──────────────────┬───────────────────┘
                          │ HTTPS / Socket.IO
                 ┌────────▼─────────┐
                 │ Express API      │
                 │ Auth · Match     │
                 │ Predictions      │
                 │ Chat · Ask       │
                 └───────┬──────────┘
                         │
        ┌────────────────┼───────────────────┐
        │                │                   │
 ┌──────▼──────┐  ┌──────▼──────┐    ┌───────▼────────┐
 │ Ball engine │  │ SQLite      │    │ Gemini API     │
 │ 3s interval │  │ persistent  │    │ Q&A / moderation│
 └──────┬──────┘  └─────────────┘    └────────────────┘
        │
 ┌──────▼──────────────────────────────────┐
 │ Socket.IO broadcast: ball:new, snapshot, │
 │ match:reset, match:result, chat:new      │
 └─────────────────────────────────────────┘
```

## Data model

- **users**: `id`, `name`, unique `email`, bcrypt `password`, `created_at`.
- **balls**: `id`, `match_id`, `innings`, `over_no`, `ball_no`, `runs`, `extra`, `wicket`, `batter`, `bowler`, `commentary`, `created_at`.
- **predictions**: `id`, `user_id`, `match_id`, `predicted_runs`, `predicted_winner`, `points`, `created_at`. One prediction per user per match.
- **chat**: `id`, `user_id`, `user_name`, `match_id`, `message`, `created_at`.

## Live delivery flow

1. A server-side timer calls the simulator every 3 seconds.
2. The simulator updates innings state, creates commentary and persists the delivery to SQLite.
3. The server emits `ball:new` with the ball and current score to every connected socket.
4. On connection/reconnection, `match:snapshot` returns the current score, recent balls and chat history. The client therefore catches up after a network interruption.
5. At innings end, the simulator starts the chase; after a result it resets the demo match.

## API and security

REST endpoints are documented in README. Protected routes use JWT bearer tokens. Passwords are hashed with bcrypt. Express Helmet, JSON body size limits and API rate limiting are enabled. Chat is length-limited and optionally moderated with Gemini. User-generated strings are escaped before rendering in the browser.

## Trade-offs

- **SQLite** keeps setup small and makes the demo easy to run. For high write concurrency and horizontal scaling, migrate to PostgreSQL.
- **One Node process** owns the simulator and Socket.IO broadcasts. Run one instance for the demo; production fan-out across instances should use a Socket.IO Redis adapter and a single elected simulator worker.
- **Synthetic ball engine** guarantees a continuously live demo without relying on an external sports-data provider.
- **Gemini is optional** so the app remains demonstrable without a paid API key. Fallback responses keep core flows available but are not LLM-generated.
- **Single static frontend** avoids a separate frontend build pipeline and reduces deployment friction under a short deadline.

## Reliability notes

Socket.IO reconnects automatically and the server sends a fresh snapshot. The client also loads current score and chat through REST on page load. For production, add health monitoring, backup/restore, durable job leadership and load testing.
