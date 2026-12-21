# TypeRace — Multiplayer Typing Arena

PS 03 | Team TypeRace

## Team

| Name | Roll No. | GitHub | Primary responsibility |
|------|----------|--------|------------------------|
| Add names | Add numbers | Add URLs | Auth, realtime, scoring, frontend |

## Live Links

- Frontend: local setup
- Backend: local setup
- Demo video: add before submission

## Tech Stack

React, Vite, React Router, Recharts, Lucide, Socket.io client, Node.js, Express, Socket.io, Zod, JWT, bcryptjs.

## Features

- [x] Racer, guest, and admin authentication
- [x] Quick matchmaking and public/private room foundation
- [x] Synced countdown and server-started race events
- [x] Server-side replay scoring and anti-cheat signals
- [x] Live WPM and server-derived track progress
- [x] One-time persisted race standings and verified-result leaderboard
- [x] Practice, profile, leaderboard, and admin screens
- [ ] Redis and tournament mode are optional bonuses

## Architecture

The React client maintains keystroke batches locally and sends them to Socket.io every 200 ms. The server owns room state, countdown timestamps, keystroke replay, WPM/accuracy, and anti-cheat decisions. REST endpoints provide auth, profiles, leaderboards, and text administration.

## Local Setup

1. `cd server && npm install && cp .env.example .env`
2. `npm run seed && npm run dev`
3. In another terminal: `cd client && npm install && npm run dev`
4. Open `http://localhost:5173`

## Environment Variables

### Server (`server/.env`)

| Variable | Required | Purpose |
|----------|----------|---------|
| `PORT` | No | API and Socket.io port; default `5000` |
| `MONGO_URI` | Production | MongoDB Atlas connection string |
| `JWT_SECRET` | Production | Strong secret used to sign access tokens |
| `CLIENT_URL` | Production | Exact frontend origin used by CORS |

### Frontend (`client/.env`)

| Variable | Required | Purpose |
|----------|----------|---------|
| `VITE_SERVER_URL` | Production | Public backend HTTP/WebSocket origin |

Copy `server/.env.example` and `client/.env.example` before starting. Never commit real credentials.

## Test Credentials

- Admin: `admin@typerace.local / Admin@123`
- Racer: `racer@typerace.local / Racer@123`

## API Documentation

The REST API uses `/api/v1`. Core endpoints include `/auth/register`, `/auth/login`, `/auth/guest`, `/rooms`, `/leaderboard`, `/users/:username/stats`, `/texts`, and `/races/:id`. Socket events include `time:ping`, `room:quick`, `room:join`, `room:state`, `race:start`, `race:keys`, `race:progress`, `race:result`, and the room-wide `race:results` standings event.

Responses use:

```json
{ "success": true, "data": {} }
```

or:

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Invalid request" } }
```

Protected REST endpoints require `Authorization: Bearer <accessToken>`.

## Deployment

- Deploy the React `client` directory to Vercel or Netlify.
- Set `VITE_SERVER_URL` to the public backend URL.
- Deploy `server` to Render or Railway with WebSocket support.
- Set `PORT`, `JWT_SECRET`, `CLIENT_URL`, and `MONGO_URI`.
- Configure MongoDB Atlas network access and a database user.
- Use HTTPS origins for CORS and Socket.io in production.

## Known Limitations

Live room state is intentionally in-memory for a single server instance. MongoDB is used when `MONGO_URI` is configured; otherwise accounts and final race records use the current process fallback and reset on restart. Configure MongoDB and Redis or a shared room store before horizontally scaled deployment.
