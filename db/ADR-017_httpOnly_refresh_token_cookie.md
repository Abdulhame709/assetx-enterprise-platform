# ADR-017 — Move the refresh token to an httpOnly cookie (F-6)

**Status:** Accepted — implemented 2026-12-09
**Date:** 2026-12-09
**Deciders:** Principal Software Architect, Security Reviewer, Staff Frontend Engineer
**Related:** ADR-004 (RLS) · ADR-009 (Authorization) · ADR-016 (Frontend auth integration) · Finding F-6

---

## Context

The web client authenticates against the API with two JWTs:

- **Access token** — 15 minutes, sent as `Authorization: Bearer`.
- **Refresh token** — 7 days, rotated one-time on every `POST /auth/refresh`.

Both tokens are currently kept in memory and persisted in `localStorage`
(`web/src/lib/auth/token-store.ts`, keys `assetx.access.v1` / `assetx.refresh.v1`).
The backend stores only the SHA-256 digest of each refresh token in `auth_sessions`
(`token_hash`, `expires_at`, `revoked_at`, `replaced_by`) and rotates it atomically
(`AuthService.refresh`), so a replayed token is rejected with `SESSION_REVOKED`.

ADR-016 accepted this trade-off explicitly and recorded httpOnly cookies as the
planned hardening. Finding F-6 re-opens it:

- Any JavaScript running on the origin can read `localStorage`. One XSS — through
  the app, a dependency, a browser extension or a compromised preview build — can
  exfiltrate a **7-day refresh token** and keep the session alive long after the
  page is closed.
- CSP and sanitised error rendering reduce the likelihood of XSS but do not remove
  an existing XSS, and do not protect against malicious extensions.
- The access token alone is short-lived; the long-lived secret is the problem.

The backend already supports the required pieces: CORS is configured with
`credentials: true` and an explicit origin allowlist, refresh rotation is atomic,
and logout revokes the server-side session. No password or token value is ever
logged.

## Decision

Adopt **httpOnly refresh cookie + in-memory access token + CSRF defence** for the
web client. Mobile keeps the existing Bearer contract.

### Cookie contract

| Property | Value | Rationale |
|---|---|---|
| Name | `__Host-ax_refresh` | `__Host-` forbids `Domain`, forces `Path=/` and `Secure`, so a subdomain cannot overwrite it. Plain-HTTP local dev drops the prefix (`ax_refresh`) because browsers reject a `__Host-` cookie without `Secure`; staging/production always keep it. |
| Value | the opaque refresh JWT | Never exposed to JavaScript. |
| `HttpOnly` | yes | Unreadable from `document.cookie`. |
| `Secure` | yes (except explicit local-dev opt-out) | HTTPS only. |
| `SameSite` | `Lax` | Not sent on cross-site POST, which blocks the classic CSRF shape; also survives top-level navigation. |
| `Path` | `/` | Required by `__Host-`; the cookie is sent with API calls but is unreadable and adds only a few hundred bytes. |
| `Max-Age` | `604800` (7 days) | Matches `REFRESH_SESSION_TTL_MS`. |
| `Domain` | none | Host-only. |

The access token is **never persisted**. It lives in a module-level variable for the
lifetime of the tab. On boot/reload the client calls `POST /auth/refresh` once; the
cookie authenticates it and a fresh access token is returned.

### CSRF defence (defence in depth)

1. `SameSite=Lax` on the refresh cookie.
2. `Origin`/`Referer` allowlist check on every cookie-authenticated state change
   (`POST /auth/refresh`, `POST /auth/logout`), rejecting missing or foreign origins.
3. Double-submit token: `POST /auth/login` and `/auth/refresh` also set
   `__Host-ax_csrf` (readable by JS, random 32 bytes, `Secure`, `SameSite=Lax`,
   `Path=/`). The web client echoes it in `X-CSRF-Token`; the server compares it in
   constant time with the cookie and rejects mismatches with `403 CSRF_INVALID`.
   `__Host-` prevents a sibling subdomain from planting a matching pair.
4. Auth responses carry `Cache-Control: no-store`.

`GET`/`HEAD` remain safe methods; no cookie-authenticated state change is allowed
through them.

### Endpoint behaviour

| Endpoint | Web (cookie mode) | Mobile (unchanged) |
|---|---|---|
| `POST /auth/login` | Sets `__Host-ax_refresh` + `__Host-ax_csrf`; returns `{ accessToken, user }` (no refresh token in the body). | Returns `{ accessToken, refreshToken, user }`. |
| `POST /auth/refresh` | Reads the cookie, rotates it, sets the new cookie and CSRF token, returns `{ accessToken }`. | Sends `{ refreshToken }` in the body; receives `{ accessToken, refreshToken }`. |
| `POST /auth/logout` | Revokes the session named by the access token **and** the refresh cookie, clears both cookies. | Revokes the Bearer session; client discards its tokens. |

Body-based refresh is accepted only for native clients (no `Origin` header and an
explicit `X-Client: mobile` marker) and can be disabled with
`AUTH_ALLOW_BODY_REFRESH=false`. The web client never sends a refresh token in a
body.

### Rotation and replay containment

The existing atomic rotation stays. Add replay containment: when a **revoked**
refresh token is presented, walk the `replaced_by` chain (recursive CTE) and revoke
every descendant session. If an attacker rotated first, the legitimate client's
failed refresh kills the attacker's descendant too, instead of leaving it valid for
7 days. This needs no schema change.

A short grace window (`AUTH_REFRESH_REUSE_GRACE_SECONDS`, default 30) skips
containment when the token was rotated moments ago: that is the normal multi-tab
race, not theft. `0` disables the grace for a strict deployment.

### Multi-tab behaviour

Each tab holds its own access token in memory. Cookies are shared, so after one tab
rotates, another tab's in-flight refresh may present the previous value and receive
`401`. The client retries the refresh **once** after a short delay; the retry reads
the cookie the winning tab just set and succeeds. If the retry fails, the tab clears
its state and routes to login. No refresh token is shared through storage.

### Deployment prerequisite

Cookies only work when the web app and the API are **same-site**:

- Production (Caddy serving web and `/api` on one origin) and standalone/staging
  (Next rewrite) already satisfy this.
- The split preview deployment (Netlify web + Vercel API on different sites) cannot
  use third-party cookies reliably: browsers block them and `SameSite=Lax` will not
  send them cross-site. Preview builds therefore keep `AUTH_COOKIE_MODE=off` and the
  Bearer flow until they are moved behind the same site or a BFF.

## Options considered

| Option | Verdict |
|---|---|
| **A. Keep `localStorage`, strengthen CSP** | Rejected. CSP lowers XSS probability but does not protect an existing XSS or a malicious extension; the 7-day secret remains readable. |
| **B. Memory only, no persistence** | Rejected as the primary design. Safest storage, but every reload and every new tab forces a login. Acceptable as a fallback if cookies are impossible. |
| **C. httpOnly refresh cookie + in-memory access + CSRF** | **Chosen.** Removes the long-lived secret from JavaScript, keeps rotation and revocation, and is a contained change. |
| **D. Full BFF / server-side session ID** | Strongest (no JWT in the browser at all), but a larger architecture change (session store, CSRF, per-request proxy, mobile divergence). Recorded as the future option if the threat model demands it. |

## Consequences

**Positive**

- XSS can no longer exfiltrate a 7-day credential; the blast radius is the 15-minute
  in-memory access token and only while the tab is open.
- Logout and password change still revoke the server-side session; clearing the
  cookie removes the client copy.
- Refresh rotation and replay detection become meaningful containment: a stolen
  rotated token revokes its descendants.
- No token value in `localStorage`, so browser storage inspection and most
  client-side scraping tools find nothing.
- Future `EventSource`/SSE endpoints work without a query-string token, because the
  browser attaches the cookie automatically.

**Negative / trade-offs**

- Every page load performs one refresh round-trip before the first authenticated
  request; a short loading state is required.
- CSRF handling becomes mandatory (Origin check + double-submit token) and must be
  covered by tests.
- Cookie mode requires same-site deployment; the split preview keeps Bearer mode.
- A user with two tabs may occasionally see one failed refresh and a retry.
- `Secure` cookies need HTTPS; local development needs an explicit opt-out flag
  (never enabled in staging/production).

**Residual risks**

- XSS while the tab is open can still call the API as the user (it cannot steal the
  refresh token). CSP, output encoding and dependency review remain required.
- Malware or a compromised browser profile can read cookies; httpOnly only defends
  against page scripts.
- Cookie theft via a network attacker is prevented by `Secure` + HSTS.

## Migration plan

Each phase is independently deployable and reversible with `AUTH_COOKIE_MODE`
(`off` | `dual` | `only`).

1. **Backend, dual mode.** Cookies are read from the raw `Cookie` header by a small,
   tested helper in `backend/src/api/auth/auth-cookies.ts`; no `cookie-parser`
   dependency was added (the JWT is already signed, so signed cookies add nothing).
   `login`/`refresh` set the cookies in addition to the current body response;
   `refresh` and `logout` accept the cookie; add the Origin and CSRF checks
   (enforced only when the cookie is used). Mobile behaviour is unchanged.
2. **Web, cookie mode.** Stop writing `assetx.access.v1` / `assetx.refresh.v1`; keep
   the access token in memory; refresh on boot; send `X-CSRF-Token` on auth calls and
   set `credentials: 'include'` on `fetch` (harmless same-origin, required if
   `NEXT_PUBLIC_API_URL` is cross-origin); clear legacy keys on first load
   (`localStorage.removeItem`). Keep the Bearer path behind the flag for preview
   deployments.
3. **Enforce.** Set `AUTH_COOKIE_MODE=only`, disable body refresh for browsers,
   remove the legacy storage code and the dual response fields.

**Rollback:** set `AUTH_COOKIE_MODE=off`, redeploy the previous web build (or let the
flag restore the Bearer path), clear the two cookies, and require a fresh login. No
database migration is needed for the rollback; the optional `family_id` variant is
not used (replay containment walks `replaced_by`).

## Verification

Implemented and verified locally on 2026-12-09:

- `backend/test/auth-cookies.unit.spec.ts` — 12/12: mode/secure resolution, `__Host-`
  prefix, cookie parsing, constant-time CSRF compare, Origin allowlist, native
  detection, cookie emission/clearing.
- `backend/test/auth-cookie-mode.e2e.spec.ts` — 10/10: real HTTP app over PGlite.
  `only` mode login sets `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`
  and hides the refresh token; rotation rejects replay; missing CSRF or foreign
  Origin → `403 CSRF_INVALID`; browser body refresh refused; mobile body refresh
  works; `AUTH_ALLOW_BODY_REFRESH=false` blocks it; `dual` and `off` behave as
  documented; logout clears both cookies and revokes the session.
- `backend/test/auth.integration.spec.ts` — 15/15, including replay containment
  outside the grace window (whole `replaced_by` chain revoked), the multi-tab grace
  window (rotated session survives), and logout revoking access + refresh sessions.
- `web` — `tsc --noEmit` clean, 160/160 Vitest tests: cookie mode never writes
  tokens to storage, `/auth/refresh` posts an empty body with credentials, one
  retry after a lost rotation race, skips the round-trip without a CSRF cookie,
  legacy keys purged.

Remaining manual/staging checks (not executable on this machine):

- Reload keeps the session; two tabs refresh without a logout loop; logout clears
  cookies; CSP/Lighthouse unchanged.
- Staging: HTTPS + `Secure` cookie accepted; plain HTTP rejected; `SameSite`
  behaviour verified from a cross-site page.


## References

- OWASP ASVS 3.4 (cookie-based session management) and 3.5 (CSRF).
- OWASP CSRF Prevention Cheat Sheet (double-submit + Origin validation).
- ADR-016 — Frontend Authentication Integration.
- `backend/src/application/auth.service.ts`, `backend/src/api/auth/auth.controller.ts`,
  `backend/src/bootstrap/create-app.ts`, `web/src/lib/auth/token-store.ts`,
  `web/src/lib/api/client.ts`.
