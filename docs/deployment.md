# Scrambler Deployment & Authentication Documentation

**Last updated:** 2026-12-31

This document records where Scrambler is deployed, what was built and configured to enable authentication and live Google Gemini analysis on both local and hosted servers, what has been verified, and what remains open.

---

## 1. Where Scrambler Is Deployed

| Item | Details |
| --- | --- |
| **Hosting Platform** | [Vercel](https://vercel.com) using **Vercel Services** (**Beta on all plans**) |
| **Account / Team** | `maparijay1000-9600` · Team **Scrambler** (`scrambler1`, Hobby plan) |
| **Vercel Project** | `scrambler` (`prj_YwehnBBDQvnjrszs0WFO7U5UHDuQ`) |
| **Production URL** | https://scrambler-omega.vercel.app |
| **Latest Deployment** | `dpl_BKrauh3JE8BboMucmzyqn1MaWxSM` ([inspect](https://vercel.com/scrambler1/scrambler/BKrauh3JE8BboMucmzyqn1MaWxSM)) · `https://scrambler-qmhrnuhq9-scrambler1.vercel.app` |
| **Initial Deployment** | `dpl_ETirvMtQWCiW3gYbSLQV5N7aAeNu` (`https://scrambler-k86ka9tp4-scrambler1.vercel.app`, before local auth & Postgres) |
| **Compute Region** | `iad1` (Washington, D.C., USA — East), Fluid Compute enabled, backend `maxDuration: 60` |
| **Runtimes** | Node.js `26.x` (Vite frontend) · Python `3.12` default on Vercel (FastAPI backend) |
| **Database** | **Neon Postgres** — `scrambler-db`, plan `free_v3` (**Free**), region `iad1`, `auth=false` ([Neon dashboard](https://vercel.com/d/dashboard/integrations/neon/icfg_FRlbIeHIlclPdiynNzcupkGT/resources/store_KOCahq2DUvAfnRby)) |
| **Deployment Protection** | **Vercel Authentication** enabled (`ssoProtection: all_except_custom_domains`) |
| **Git Repository** | `https://github.com/rajvardhan-ui/Scrambler.git` (not yet connected to Vercel for auto-deploys) |

### Service Routing (`vercel.json`)

Both frontend and backend ship atomically in one Vercel project via `services`:

- **Frontend (`frontend`)**: `root: "."`, framework `vite`, build command `npm run build:projects`, output directory `dist`, SPA catch-all rewrite to `/index.html`.
- **Backend (`backend`)**: `root: "backend"`, framework `fastapi`, entrypoint `app.main:app`, excludes `tests/**` and `**/__pycache__/**`, `maxDuration: 60`.
- **Top-level rewrites**:
  - `/api/(.*)` → `backend`
  - `/healthz`, `/readyz`, `/docs(.*)`, `/openapi.json`, `/redoc(.*)` → `backend`
  - `/(.*)` → `frontend`

---

## 2. What Was Done

### A. Vercel Setup & Configuration
- Created the `scrambler` project on the **Scrambler** (`scrambler1`) team using the `services` preset.
- Added [vercel.json](../vercel.json) and [.vercelignore](../.vercelignore) to deploy the Vite frontend and FastAPI backend together while excluding `.env*`, tests, docs, infra templates, local tools, SQLite files, and Docker files.
- Updated [.gitignore](../.gitignore) to ignore `.vercel` (removed the duplicate `.env*` line appended by `vercel link`).
- Authenticated the local Vercel CLI and linked `D:\Scrambler` to `scrambler1/scrambler`.

### B. Neon PostgreSQL Database
- Accepted Neon Marketplace terms (explicitly approved) and installed Neon on `scrambler1` (`installationId: icfg_FRlbIeHIlclPdiynNzcupkGT`).
- Provisioned `scrambler-db` (`store_KOCahq2DUvAfnRby`, `free_v3` Free tier, region `iad1`, `auth=false`) and connected it to `scrambler`.
- Updated [backend/app/database.py](../backend/app/database.py) to normalize both `postgres://` and `postgresql://` connection strings to `postgresql+psycopg://` for SQLAlchemy 2.0 + Psycopg 3.
- Initialized all **7 tables** against the unpooled Neon connection (`DATABASE_URL_UNPOOLED`) and confirmed pooled runtime connectivity (`DATABASE_URL`):
  - `projects`
  - `revisions`
  - `project_members`
  - `project_access_log`
  - `documents`
  - `users`
  - `sessions`

### C. Authentication (Email / Password + Database Sessions)
Added full local/database-backed authentication while keeping AWS Cognito JWKS / PKCE support intact:

#### Backend
- [backend/app/database.py](../backend/app/database.py) — Added `users` (`id` UUID PK, unique lowercase `email`, display `name`, `password_hash`, `created_at`) and `sessions` (`token_hash` SHA-256 PK, FK `user_id`, `expires_at`, `created_at`).
- [backend/app/local_auth.py](../backend/app/local_auth.py) — New module implementing:
  - Password hashing with stdlib `hashlib.scrypt` (`n=16384`, `r=8`, `p=1`, `dklen=32`, random 16-byte salt per user) and constant-time checks via `hmac.compare_digest`.
  - Uniform dummy `scrypt` verification for unknown emails to reduce timing side channels.
  - 24-hour opaque bearer tokens prefixed with `scr_` (`secrets.token_urlsafe(32)`), stored in Postgres/SQLite **only as SHA-256 hex digests**.
  - Instant server-side revocation on logout and opportunistic pruning of expired sessions on login/signup.
  - Enabled automatically when `COGNITO_ISSUER` is empty and `DATABASE_URL` is set, or controlled explicitly via `SCRAMBLER_LOCAL_AUTH=1|0`. Disabled whenever `COGNITO_ISSUER` is set.
- [backend/app/auth.py](../backend/app/auth.py) — Resolves `scr_` tokens via `auth_engine` / `verify_local_token`; keeps Cognito JWKS verification authoritative when `COGNITO_ISSUER` is configured and keeps `current_user(credentials)` callable directly.
- [backend/app/api.py](../backend/app/api.py) — Added:
  - `GET /api/v1/auth/config` → `{"local": bool, "cognito": bool}`
  - `POST /api/v1/auth/signup` → `201` (`409` duplicate email, `422` invalid input)
  - `POST /api/v1/auth/login` → `200` (`401` generic `"Invalid email or password."`)
  - `POST /api/v1/auth/logout` → `204` (idempotent session deletion)
  - `GET /api/v1/auth/me` → `{subject, email, name}` (local profile)
  - Kept `GET /api/v1/me` returning exact `{"subject": actor}`.
  - Wired `auth_engine` into `authorize_analysis` so authenticated local sessions unlock `/api/v1/analysis`, `/api/v1/analysis/extract`, and `/api/v1/criterion` even with `SCRAMBLER_PREVIEW=0`.
- [backend/app/main.py](../backend/app/main.py) — Updated `/readyz` to check `users` and `sessions` alongside the original 5 tables.
- [backend/tests/test_local_auth.py](../backend/tests/test_local_auth.py) — Added 5 unit tests covering lifecycle, hashing, duplicate/validation errors, expiry pruning, Cognito isolation, and `/readyz`.

#### Frontend
- [src/session.ts](../src/session.ts) — Added `loginWithPassword`, `signupWithPassword`, `logoutLocal`, `fetchAuthConfig`, and `sessionStorage` persistence (`scrambler.local_session`) for local `scr_` sessions only. Cognito access tokens remain strictly in memory.
- [src/Account.tsx](../src/Account.tsx) & [src/auth.css](../src/auth.css) — Added a responsive dark/light-theme tabbed **Sign in / Create account** card with password visibility toggle, inline validation, error alerts, account greeting/email, and `Open chat` / `New server project` links. Skips `/api/v1/auth/config` when Cognito is configured so Cognito flows stay unchanged.
- [src/Landing.tsx](../src/Landing.tsx), [src/main.tsx](../src/main.tsx), [src/icons.ts](../src/icons.ts) — Added `#login` and `#signup` routes, header **Sign in** / account link in `projects` mode, session expiry/cleanup wiring, and `Eye`, `EyeOff`, `LogOut`, `UserRound` icons.
- [vite.config.ts](../vite.config.ts) & [tests/run-ui.mjs](../tests/run-ui.mjs) — Proxied `/api/v1/auth/*` to `http://127.0.0.1:8000` in dev and updated the proxy assertion.

### D. Environment Variables Configured on Vercel
*(Names and types only — no secret values recorded.)*

| Key | Type | Environments | Notes |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Secret | Production, Preview | Copied from local `.env` |
| `GEMINI_MODEL` | Config (Encrypted) | Production, Preview | `gemini-3.5-flash-lite` |
| `SCRAMBLER_PREVIEW` | Config (`plain`) | Production, Preview | `0` (anonymous Gemini access disabled) |
| `SCRAMBLER_LOCAL_AUTH` | Config (`plain`) | Production, Preview | `1` (email/password accounts enabled) |
| `DATABASE_URL` | Config (Neon) | Production, Preview, Development | Pooled Neon Postgres URL |
| `DATABASE_URL_UNPOOLED` | Config (Neon) | Production, Preview, Development | Direct Neon URL for schema initialization |

> Neon also injected its standard companion variables (`PG*`, `POSTGRES_*`, `NEON_*`, and Neon-managed `AWS_*` keys). Server-side S3 DOCX archiving remains disabled while `SCRAMBLER_BUCKET` is unset.

---

## 3. Verification Completed

### Local Checks
- **Node unit tests**: `39/39` passed (`npm test`).
- **Frontend builds**: `npm run build` and `npm run build:projects` passed with strict TypeScript checking.
- **Backend unit tests**: `74/74` passed (`backend/tests/`, including 5 new tests in `test_local_auth.py`).
- **Local Auth E2E (Playwright against real FastAPI + SQLite)**: Verified Sign in / Sign up tabs, password mismatch validation, signup, unlocked chat, reload persistence, logout server-side revocation (`401`), bad-password rejection, re-login, dark/light themes, and 390px mobile layout with zero page errors.

### Live Production Checks (`https://scrambler-omega.vercel.app`)
- `GET /healthz` → `200` (`{"status":"ok"}`)
- `GET /readyz` → `200` (`{"status":"ready"}`)
- `GET /api/v1/auth/config` → `200` (`{"local":true,"cognito":false}`)
- `GET /api/v1/me` (anonymous) → `401` (`Sign in required.`)
- `POST /api/v1/analysis` (anonymous) → `401` (`Sign in required.`)
- **Live E2E Smoke Test**: Created a temporary account → verified `/api/v1/me` → ran `POST /api/v1/analysis` against **live Gemini** (`1` item, `12` clarifying questions returned) → logged out → confirmed token revoked (`Sign in required.`) → deleted the temporary user and session from Neon Postgres.
- **Runtime error logs**: `0` errors found (`vercel logs -q level:error --since 30m`, Hobby plan retention window).

---

## 4. What Is Remaining

### High Priority (Before Sharing Publicly)
- [ ] **Commit and push changes to GitHub**: Review all modified/untracked files in `git status` (note there are also local changes outside the auth/Vercel work in the working tree), commit, and push to `rajvardhan-ui/Scrambler`.
- [ ] **Connect GitHub to Vercel**: Install the Vercel GitHub App on `rajvardhan-ui/Scrambler` and run `vercel git connect` so future pushes deploy automatically.
- [ ] **Review Deployment Protection**: **Vercel Authentication** (`all_except_custom_domains`) currently requires visitors to sign into your Vercel team. Before disabling it for public users, add **rate limiting / bot protection / signup restrictions** (e.g., Vercel Firewall / BotID / invite gating) so public sign-ups cannot exhaust your Gemini API quota.
- [ ] **Enable 2FA on Vercel**: Recommended by Vercel CLI at https://vercel.com/account/settings/authentication?setup=authenticator.
- [ ] **Revoke temporary Protection Bypass secret**: Running `vercel curl` for verification added a *Protection Bypass for Automation* secret on the project — revoke it in **Project Settings → Deployment Protection** if no longer needed.

### Platform & Feature Follow-Ups
- [ ] **Attachment upload size limit (4.5 MB vs 8 MiB)**: Vercel Functions enforce a 4.5 MB request body limit, while Scrambler's chat allows up to 8 MiB locally (`/api/v1/analysis/extract`). Either lower the client/server limit to 4 MB on Vercel or switch to direct-to-storage uploads (e.g., Vercel Blob or S3 presigned URLs).
- [ ] **Pin Python version**: Vercel defaulted to Python `3.12` (Docker/CI use `3.14`). Optionally add `backend/.python-version` with `3.14` to match CI/Docker.
- [ ] **Observability & monitoring**: `0` log drains or error trackers are configured, and the Vercel Hobby plan retains runtime logs for only 30 minutes.
- [ ] **Password recovery & email verification**: Local accounts currently support sign-up, sign-in, and logout only (no forgot-password flow or email confirmation).
- [ ] **Custom domain** (optional): Attach a custom domain in Vercel Project Settings if desired.
- [ ] **Optional S3 DOCX archiving**: Configure a dedicated private bucket (`SCRAMBLER_BUCKET`, `AWS_DEFAULT_REGION`, and credentials) if server-side DOCX archiving is needed; inspect the Neon-injected `AWS_*` variables first so there are no credential conflicts.
- [ ] **Database migrations & backups**: Schema initialization uses additive `metadata.create_all`; add migration tooling (e.g., Alembic) and confirm backup/restore retention before non-additive schema changes.

### Existing Test & SRS Items Still Open
- [ ] **Pre-existing UI test mismatches** (unrelated to auth, from commit `b35b55e`):
  - `tests/acceptance_ui.py` → `test_selected_exports` expects `"Open questions What response time"` without `"1. "` numbering.
  - `tests/server_ui.py` → `test_account_lifecycle` expects source without the `[catalog.png]\n` attachment prefix; `test_owner_undo_survives_reopening_and_preserves_prior_brief` and `test_shared_project_visibility_and_revocation` timed out waiting for the `"Yes"` button.
- [ ] **AWS / SRS items** (tracked in [docs/aws.md](aws.md) and [docs/worker-plan.md](worker-plan.md)): Live Cognito (only if replacing local auth), native Word/PDF print review, real screen-reader pass, expanded Gemini semantic evaluation, and SRS section 12.3 owner decisions.

---

## 5. Quick Operational Reference

### Run Locally (Backend + Frontend)
Terminal 1 — Backend (from `D:\Scrambler\backend`):
```powershell
$env:PYTHONPATH = "D:\Scrambler\.tools\server;D:\Scrambler\.tools\word;D:\Scrambler\.tools\cloud"
$env:DATABASE_URL = "sqlite:///./scrambler.db"
$env:SCRAMBLER_LOCAL_AUTH = "1"
$env:SCRAMBLER_PREVIEW = "0"
python -m app.database
python -m uvicorn app.main:app --env-file ../.env --host 127.0.0.1 --port 8000 --no-access-log
```

Terminal 2 — Frontend (from `D:\Scrambler`):
```powershell
npm run dev:projects
```

### Redeploy to Vercel Production
```powershell
npx --yes vercel deploy --prod --yes
```

### Re-run Schema Initialization (Only for Additive Table Changes)
```powershell
npx --yes vercel env pull .env.prod.tmp --environment=production --yes
# Load DATABASE_URL_UNPOOLED from .env.prod.tmp, run `python -m app.database` from backend/, then delete .env.prod.tmp
```

### Check Deployment Logs
```powershell
npx --yes vercel logs --deployment https://scrambler-omega.vercel.app --since 30m
```
