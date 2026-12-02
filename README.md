# AKHOR Backend (Node.js + Express + Prisma PostgreSQL + S3 Media)

Production sync & media backend for the **AKHOR** Android reading & writing studio.

## Endpoints
- `GET /` — Service status check
- `GET /health` — Live PostgreSQL connection healthcheck
- `POST /api/auth/session` — Initialize/update signed-in Firebase author session
- `GET /api/preferences` / `PUT /api/preferences` — Sync user reading & theme preferences
- `POST /api/sync/push` / `GET /api/sync/pull` / `GET /api/sync/events` — Offline-first delta sync & SSE stream
- `POST /api/media/upload` / `GET /media/:uid/:filename` / `DELETE /api/media/:id` — S3-compatible media sync

## Deploying Live (GitHub + Prisma Postgres)

**Prisma Postgres** hosts your database (`DATABASE_URL`), while a Node.js cloud host (such as **Render**, **Railway**, **Koyeb**, or **Fly.io**) runs this Express backend directly from GitHub:

1. Connect `https://github.com/Ashadujjaman50/EBook-Application-BackEnd` to **Render** (Blueprint via `render.yaml` or Web Service), **Railway**, or **Koyeb**.
   - Build Command: `npm ci`
   - Start Command: `npm start` (automatically applies `db/schema.sql` migrations on startup)
   - Health Check Path: `/health`
2. Add these Environment Variables in your live host dashboard (copy values from your local `.env`, **never commit `.env` to GitHub**):
   - `DATABASE_URL` (your Prisma Postgres connection string)
   - `FIREBASE_PROJECT_ID` (and optionally `FIREBASE_SERVICE_ACCOUNT_JSON` if full Admin credentials are needed)
   - `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE=true`
   - `PUBLIC_BASE_URL` = your live HTTPS URL (optional on Render, auto-detected via `RENDER_EXTERNAL_URL`)
   - `CORS_ORIGIN=*`
3. Once deployed, verify `https://<your-live-domain>/health` returns `{"status":"ok","database":"postgresql"}`.
4. Point the Android app (`EBook Android/.env`) to the live HTTPS URL:
   ```env
   AKHOR_API_BASE_URL=https://<your-live-domain>/
   ```
   Then rebuild the Android app.
