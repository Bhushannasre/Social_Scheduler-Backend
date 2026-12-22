# Scheduler: AI-powered social media scheduler (Backend API)

Create, schedule and auto-publish posts to X, LinkedIn, Facebook and Instagram from one dashboard.
AI writes captions in your chosen tone (one tailored version per platform), generates images,
and a background scheduler publishes on time.

**Live demo:** https://socialscheduler-frontend-eta.vercel.app · **API health:** https://p01--socialscheduler--vbkgvgdj7dwz.code.run/api/health

## Features
- **AI Composer**: Gemini 2.5 Flash writes posts in 10 tones; platform-aware mode writes a separate
  version for each network (X ≤ 280 chars, LinkedIn professional, Instagram hashtags...), editable before scheduling.
- **AI images** with automatic fallback: Leonardo → Gemini image → Pollinations, stored on Cloudinary.
- **Scheduler**: a cron job publishes due posts every minute through the Zernio API, records failures with a reason.
- **Calendar**: month / week views, drag a post to another day to reschedule, retry failed posts.
- **Analytics**: published per day, best posting hour, platform and tone breakdowns, engagement from Zernio.
- **Social accounts** connected via OAuth (Zernio), JWT auth, responsive UI, 3D animated landing page.

## Tech stack
| Layer | Tech |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, React Router 7 (deployed on Vercel) |
| Backend | Node.js, Express 5, TypeScript, Mongoose, node-cron (deployed on Render) |
| Data | MongoDB Atlas, Cloudinary (media) |
| AI / APIs | Google Gemini, Leonardo AI, Pollinations, Zernio (social publishing & OAuth) |

**Frontend repo:** https://github.com/Bhushannasre/Social_Scheduler-Frontend

## Run locally
```bash
cp .env.example .env        # fill in the values
npm install
npm run server              # http://localhost:8000
```
Production: `npm run build`, then `npm start` (runs `dist/server.js`).

## Deploy on Northflank (free Sandbox, always on)
Create a project, then **Create service → Combined service** → pick this repo, branch `main`.
Build option: **Dockerfile** (in the repo root). Port `8000` is detected from the Dockerfile; make it **public**.
Add the runtime variables from `.env.example`, with `CLIENT_URL` set to the frontend URL (comma-separate several).
Optional health check: HTTP `GET /api/health` on port 8000.

`render.yaml` is also included if you'd rather use Render.

## Tests
`npm run test:api` runs 15 integration checks against a running server. It refuses to run
unless the database name contains `test`.

## Routes
| Method | Path | Purpose |
| --- | --- | --- |
| POST | /api/auth/register, /api/auth/login | Create account / sign in (returns JWT) |
| GET | /api/health | Health check (no auth) |
| POST | /api/social-auth/:platform/url | Get the Zernio OAuth URL for a platform |
| GET | /api/social-auth/sync | Pull connected accounts from Zernio |
| GET | /api/accounts | List connected accounts |
| DELETE | /api/accounts/:id | Disconnect an account |
| GET / POST | /api/posts | List posts / schedule a post (multipart, field `media` optional) |
| PATCH | /api/posts/:id | Reschedule / edit a scheduled or failed post |
| DELETE | /api/posts/:id | Delete a scheduled or failed post |
| POST | /api/posts/generate | AI text (+ optional image) generation |
| GET | /api/posts/generations | Previous generations |
| GET | /api/activity | Latest 10 activity events |
| GET | /api/analytics?days=7\|30\|90 | Publishing stats, AI usage, Zernio engagement |

All routes except `/api/auth/*` and `/api/health` need `Authorization: Bearer <token>`.
A cron job (every minute) publishes posts whose `scheduledFor` time has passed.
