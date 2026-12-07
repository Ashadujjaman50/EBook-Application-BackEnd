# AKHOR (অক্ষর) Backend API

Production cloud sync, authentication, media storage, and public sharing backend for the **AKHOR (অক্ষর)** ecosystem — powering both the **AKHOR Web Studio** and **AKHOR Android App**.

- **Web Frontend:** https://github.com/Ashadujjaman50/EBook-Web-Fontend
- **Android App:** https://github.com/Ashadujjaman50/EBook-Application-Kotlin

---

## Features

- **Firebase Auth & Web Session Tokens:** Verifies Firebase ID tokens and HMAC-signed Web Session Tokens (`Authorization: Bearer <token>`).
- **Mobile-to-Web QR Login:** 90-second QR handshake (`create` → mobile `verify` → web `status` polling).
- **Multi-Device Management:** Tracks active Web & Android sessions via `X-Device-Id`, `X-Device-Platform`, `X-Device-Name`, with remote revocation and PBKDF2 Lock PIN protection for mobile devices.
- **Offline-First Delta Sync & SSE:** Transactional `POST /api/sync/push` with optimistic version conflict handling, `GET /api/sync/pull?since=`, and Server-Sent Events (`GET /api/sync/events`).
- **S3-Compatible / Local Media Storage:** Authenticated JPEG/PNG/WebP uploads (up to 10 MB) with public cached streaming (`/media/:uid/:file`) and soft-delete support.
- **Public Readable Book Share:** Generates persistent share tokens (`POST /api/share/:bookId`) readable without login (`GET /api/share/:token`).
- **Auto-Migration:** Idempotently applies `db/schema.sql` against PostgreSQL on startup.

---

## API Endpoints

| Group | Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :---: | :--- |
| **Health** | `GET` | `/` | Public | Service identity & status |
| **Health** | `GET` | `/health` | Public | Live PostgreSQL connectivity check |
| **Auth** | `POST` | `/api/auth/session` | Bearer | Create/refresh user session & register device |
| **QR Login** | `POST` | `/api/auth/qr/create` | Public | Create 90s Web QR login session |
| **QR Login** | `POST` | `/api/auth/qr/verify` | Bearer | Approve QR session from Android app |
| **QR Login** | `GET` | `/api/auth/qr/status/:sessionId` | Public | Poll QR status & retrieve `webToken` |
| **Devices** | `GET` | `/api/auth/devices` | Bearer | List active signed-in devices |
| **Devices** | `DELETE` | `/api/auth/devices/:deviceId` | Bearer | Revoke a device (PIN-checked for Android) |
| **Preferences** | `GET` | `/api/preferences` | Bearer | Get user reading/theme preferences |
| **Preferences** | `PUT` | `/api/preferences` | Bearer | Update user preferences |
| **Sync** | `GET` | `/api/sync/pull?since=0` | Bearer | Pull full or delta workspace data |
| **Sync** | `POST` | `/api/sync/push` | Bearer | Push books, chapters, notes, assets, bookmarks |
| **Sync** | `GET` | `/api/sync/events` | Bearer | Realtime SSE sync stream |
| **Media** | `POST` | `/api/media/upload` | Bearer | Upload image (`multipart/form-data`) |
| **Media** | `GET` | `/media/:uid/:file` | Public | Stream uploaded image asset |
| **Media** | `DELETE` | `/api/media/:id` | Bearer | Soft-delete image asset |
| **Share** | `POST` | `/api/share/:bookId` | Bearer | Create or fetch public share token |
| **Share** | `GET` | `/api/share/:token` | Public | Read shared book & chapters without login |

---

## Tech Stack

- **Runtime:** Node.js `>= 20` + Express 5
- **Database:** PostgreSQL (`pg`) + Prisma Postgres / Prisma Compute
- **Auth & Validation:** `firebase-admin`, `zod`, `helmet`, `cors`, `express-rate-limit`
- **Storage:** `@aws-sdk/client-s3` (Cloudflare R2 / S3) with local disk fallback

---

## Local Setup & Testing

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` (never commit `.env`):
   ```env
   PORT=4000
   DATABASE_URL=postgresql://...
   FIREBASE_PROJECT_ID=akhor-51c1d
   CORS_ORIGIN=*
   PUBLIC_BASE_URL=http://localhost:4000
   # Optional S3/R2 storage (falls back to local ./uploads if omitted)
   S3_ENDPOINT=
   S3_BUCKET=
   S3_REGION=auto
   S3_ACCESS_KEY_ID=
   S3_SECRET_ACCESS_KEY=
   S3_FORCE_PATH_STYLE=true
   ```

3. **Run tests, build & start:**
   ```bash
   npm test       # Runs full PostgreSQL integration test suite (10/10 passing)
   npm run build  # Stages production bundle into dist/
   npm start      # Runs migrations and starts server
   ```

---

## Deployment

- **Prisma Cloud (Automated):** Pushes to `main` trigger `.github/workflows/prisma-deploy.yml`, which runs `npm run build` and deploys `service.mjs` (`dist/index.js`) with managed Prisma Postgres.
- **Render / Docker:** Also includes `render.yaml` and `Dockerfile` for portable Node.js container deployments.
