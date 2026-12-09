# AssetX Web — Deployment Guide

> Phase PRE-P3.1 — Real Backend & Authentication Integration.

## Deployment topology

```
Web (Next.js, static/standalone)  ──HTTPS──►  Backend (NestJS, :3001)  ──►  Database (PostgreSQL)
        │                                                     │
        │  NEXT_PUBLIC_API_URL (public)                        │  PORT, CORS_ORIGIN, secrets
```

Two deployable units: the **web app** (frontend) and the **backend** (NestJS).

## 1. Build

```bash
# Backend
cd backend
npm ci --legacy-peer-deps
npm run build                    # → dist/

# Web
cd web
npm ci
npm run build                    # → .next/ (standalone) or exported static
```

## 2. Environment (production)

### Backend
| Var | Production value |
|---|---|
| `PORT` | `3001` (or load-balanced port) |
| `CORS_ORIGIN` | exact web origin, e.g. `https://app.assetx.example.com` (never `*`) |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | from secret manager (Vault/KMS) — never committed |
| `AUTH_COOKIE_MODE` | `only` for same-site production (`dual` during rollout, `off` = legacy) |
| `AUTH_COOKIE_SECURE` | `true` (default in production; enables `__Host-` cookie names) |
| `DATABASE_*` | managed PostgreSQL connection (Supabase/RDS) in production |

### Web
| Var | Production value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://api.assetx.example.com` |
| `NEXT_PUBLIC_AUTH_MODE` | `real` |
| `NEXT_PUBLIC_AUTH_COOKIE_MODE` | `on` when the backend runs `dual`/`only`, otherwise `off` |

## 3. Run

```bash
# Backend
cd backend && node dist/main.js

# Web (standalone server)
cd web && npm run start
```

For serverless/static hosting (Vercel/Netlify), the web app is built with
`next build`; `NEXT_PUBLIC_*` vars must be set at build time (they are inlined).

## 4. HTTPS & cookies

- Terminate TLS at the load balancer / edge (HTTPS only).
- ADR-017 is implemented: with `AUTH_COOKIE_MODE=only` the refresh token lives in
  `__Host-ax_refresh` (`HttpOnly; Secure; SameSite=Lax; Path=/`) and the access
  token stays in memory. The CSRF double-submit cookie is `__Host-ax_csrf` and the
  web echoes it in `X-CSRF-Token`.
- The web build flag `NEXT_PUBLIC_AUTH_COOKIE_MODE` **must match** the backend:
  web `on` requires backend `dual` or `only`, and both must be same-site (Caddy or
  the Next `/api` rewrite). A mismatch or a split-site deployment keeps users out.
- `__Host-` requires HTTPS; plain-HTTP local dev drops the prefix. Split preview
  deployments (separate web/API sites) stay on `AUTH_COOKIE_MODE=off`.
- Set a strict **CSP** on the web app to reduce XSS exposure while the tab is open
  (the refresh cookie itself is unreadable to scripts).

## 5. Security checklist (before production cutover)

- [ ] Secrets injected via secret manager; none committed.
- [ ] `CORS_ORIGIN` set to exact origins.
- [ ] HTTPS enforced end-to-end.
- [ ] CSP + security headers configured.
- [ ] Backend Auth/Tenant(RLS)/Permission guards verified.
- [ ] Logging is sanitized (no tokens/passwords in logs).

## 6. Rollback

- **Web:** redeploy previous build artifact; `NEXT_PUBLIC_*` are build-time, so a
  full rebuild is required if they change.
- **Backend:** redeploy previous `dist/`; DB migrations are backward-compatible
  (no destructive changes in PRE-P3.1).
