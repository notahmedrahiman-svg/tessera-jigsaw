# Tessera — Collaborative Jigsaw Puzzle Studio

A full-stack web-based Jigsaw puzzle game featuring a fixed grid board, real interlocking curved pieces, long-press connected group dragging, real-time WebSocket multiplayer rooms, persistent leaderboards, SSO sign-in, and Gemini AI random puzzle generation.

## Features

- **Fixed Grid Board** — Framed, felt-lined board with crisp cell guides, adjustable ghost overlay (`Off` / `Ghost` / `Strong`), reference peek card, and smart magnetic snapping.
- **Selectable Grid Size** — Switch instantly between `3×3` (9 pcs), `4×4` (16 pcs), `5×5` (25 pcs), `6×6` (36 pcs), and `8×8` (64 pcs).
- **Long-Press Interconnected Dragging** — Short drag moves a single piece. **Hold ~0.35s** on any piece (touch or mouse) to fill the brass selection ring and pick up its entire interconnected cluster together. You can also hold `Shift` + drag or toggle the **Group** mode button in the dock.
- **Real-Time Multiplayer (`/ws`)** — Create or join 6-character rooms with shareable invite links (`?room=CODE`), live colored cursors, piece locking, synced connections/snaps, floating emoji reactions, and live room chat.
- **Leaderboard** — Persistent rankings filterable by grid size, mode (solo vs. team), and player/puzzle search.
- **SSO Sign-In** — Built-in **Google OAuth 2.0** and **GitHub OAuth 2.0** flows (enabled via environment variables) plus instant **Demo SSO** for zero-config play.
- **Random Puzzle Generation with Gemini** — Server-side `/api/generate-puzzle` endpoint powered by `gemini-2.5-flash` (scene brainstorming) and `gemini-2.5-flash-image` / `imagen-3.0-generate-002` (artwork creation). Includes an automatic rich procedural SVG studio fallback when `GEMINI_API_KEY` is not set.
- **Custom Photo Upload** — Upload any PNG, JPEG, or WebP image (up to 5 MB) to turn it into a playable solo or multiplayer puzzle.
- **Curated Gallery** — Ships with 5 original high-resolution illustrated jigsaw artworks (`Amalfi Coast`, `Kyoto Autumn`, `Alpine Balloons`, `Glass Conservatory`, `Harbor Lighthouse`).

## Local Development

```bash
npm install
cp .env.example .env
npm start
```

Open `http://localhost:3000`.

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | Server port (defaults to `3000`) |
| `BASE_URL` | For OAuth | Public app URL (e.g. `https://your-app.onrender.com`) |
| `SESSION_SECRET` | Recommended | Random secret for HMAC-SHA256 session cookies |
| `GEMINI_API_KEY` | Optional | Enables live Gemini AI random puzzle generation |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional | Enables live Google OAuth 2.0 SSO |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Optional | Enables live GitHub OAuth 2.0 SSO |

## Deployment

### Render (Blueprint)
This repo includes `render.yaml`. Connect your Git repository in Render and click **New Blueprint Instance**. Render automatically builds and deploys the Node.js HTTP + WebSocket server.

### Fly.io
This repo includes `fly.toml` and `Dockerfile`:
```bash
fly launch --copy-config
fly secrets set SESSION_SECRET="$(openssl rand -hex 32)" GEMINI_API_KEY="..."
fly deploy
```

### Google Cloud Run
This repo includes [Dockerfile](Dockerfile), [.dockerignore](.dockerignore), and [cloudbuild.yaml](cloudbuild.yaml):
```bash
gcloud run deploy tessera-jigsaw \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --port 3000 \
  --timeout 3600 \
  --session-affinity \
  --memory 512Mi \
  --set-env-vars NODE_ENV=production
```
After deployment, set `SESSION_SECRET`, `BASE_URL` (your assigned `https://...run.app` URL), `GEMINI_API_KEY`, and optional `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` or `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` via `gcloud run services update` or the Cloud Console.

> **Note on persistence:** Cloud Run containers use an ephemeral filesystem, so `data/store.json` and generated images reset on new deployments or scale-to-zero restarts. Swap the store layer for Firestore / Cloud Storage if you need permanent cloud persistence.
