# API Contract

All endpoints are versioned under `/v1` except health checks. Requests and responses use JSON (`Content-Type: application/json`), except streaming completions which use Server-Sent Events (`text/event-stream`).

## Standard Headers

Every response includes:
- `X-Request-Id` — Unique ID for tracing this request in logs and `request_logs`

Gateway endpoints (`/v1/chat/completions`) also include:
- `X-RateLimit-Limit` — Max requests per minute for this key
- `X-RateLimit-Remaining` — Requests left in the current window
- `X-RateLimit-Reset` — Unix timestamp when the window resets
- `X-Cache` — `HIT` or `MISS` (for non-streaming requests)
- `X-Served-Model` — Model slug that actually answered (shows if fallback ran)

## Consistent Error Format

Every `4xx` and `5xx` error returns the exact same shape:

```json
{
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Rate limit of 60 requests per minute exceeded.",
    "requestId": "req_01j8z4m9x2k7...",
    "details": {}
  }
}
```

Common error codes:
- `VALIDATION_ERROR` (`400`) — Request body or query failed Zod validation
- `UNAUTHORIZED` (`401`) — Missing, invalid, or revoked API key / session
- `FORBIDDEN` (`403`) — Authenticated user does not own the resource
- `NOT_FOUND` (`404`) — Resource does not exist
- `CONFLICT` (`409`) — Duplicate email or conflicting rule
- `RATE_LIMIT_EXCEEDED` (`429`) — Key exceeded its RPM limit
- `BUDGET_EXCEEDED` (`429`) — Key reached its UTC monthly USD spend budget
- `UPSTREAM_PROVIDER_ERROR` (`502`) — All primary and fallback providers failed
- `INTERNAL_ERROR` (`500`) — Unexpected server error (never leaks stack traces)

---

## 1. Health Endpoints (No Auth)

### `GET /health/live`
Checks that the Node.js process is running.
```json
{ "status": "ok" }
```

### `GET /health/ready`
Checks PostgreSQL and Redis connectivity. Returns `503` if either is down.
```json
{ "status": "ok", "services": { "database": "up", "redis": "up" } }
```

---

## 2. Gateway Endpoints (API Key Auth)

Auth header: `Authorization: Bearer lgw_live_...`

### `GET /v1/models`
Lists enabled models available through the gateway.
```json
{
  "data": [
    {
      "id": "llama-3.3-70b-versatile",
      "provider": "groq",
      "inputCostPer1m": "0.590000",
      "outputCostPer1m": "0.790000"
    }
  ]
}
```

### `POST /v1/chat/completions`
OpenAI-compatible chat completion endpoint with rate limiting, UTC monthly USD budget enforcement, caching (when `stream: false`), fallback, and async cost logging.

Request body:
```json
{
  "model": "llama-3.3-70b-versatile",
  "messages": [
    { "role": "system", "content": "You are a helpful assistant." },
    { "role": "user", "content": "Explain HTTP status 429 in one sentence." }
  ],
  "temperature": 0.2,
  "max_tokens": 200,
  "stream": false
}
```

Response (`200 OK`, when `stream: false`):
```json
{
  "id": "chatcmpl_01j8z4m9...",
  "object": "chat.completion",
  "created": 1766650000,
  "model": "llama-3.3-70b-versatile",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "HTTP 429 means you sent too many requests in a short time and need to slow down."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 28,
    "completion_tokens": 20,
    "total_tokens": 48
  }
}
```

Response (`200 OK`, when `stream: true`):
- `Content-Type: text/event-stream`
- Sends `data: {...}\n\n` chunks as tokens arrive (respecting client socket backpressure)
- Ends with `data: [DONE]\n\n`
- Logs real token counts and cost from the provider's SSE `usage` chunk (`usageEstimated: false`); if the stream disconnects early (`499` / `CLIENT_DISCONNECTED`) or fails mid-stream (`502` / `UPSTREAM_STREAM_ERROR`) before usage arrives, cancels upstream work and logs estimated tokens and cost (`usageEstimated: true`)

---

## 3. Dashboard Auth Endpoints

Auth uses an `httpOnly` session cookie (so browser JavaScript cannot steal the token).

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/v1/auth/register` | Create account (`email`, `password`), sets session cookies, returns `{ data: { id, email } }` |
| `POST` | `/v1/auth/login` | Sign in, sets session cookies, returns `{ data: { id, email } }` |
| `POST` | `/v1/auth/logout` | Expire session cookies (`204`) |
| `GET` | `/v1/auth/me` | Return current user |

Cookies set on register/login (7-day lifetime, `SameSite=Lax`, `Path=/`, `Secure` in production):
- `lgw_session` — random opaque session ID, `httpOnly`. The server keeps only its SHA-256 hash in Redis (`session:<hash>`, 7-day TTL), so `POST /v1/auth/logout` revokes it immediately
- `lgw_csrf` — random CSRF token, readable by the dashboard

CSRF protection (double-submit cookie): any `POST`, `PUT`, `PATCH` or `DELETE` sent with an `lgw_session` cookie must include an `X-CSRF-Token` header equal to the `lgw_csrf` cookie, otherwise the API returns `403 FORBIDDEN`.

CORS: only `CORS_ORIGIN` is allowed, with credentials. Allowed request headers are `Content-Type`, `X-CSRF-Token` and `X-Request-Id`; `X-Request-Id` is exposed to the browser.

---

## 4. Management Endpoints (Dashboard Session Auth)

### Projects
| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/projects` | List user's active (unarchived) projects |
| `POST` | `/v1/projects` | Create project (`name`) |
| `GET` | `/v1/projects/:projectId` | Get one active project (`404` once archived) |
| `PATCH` | `/v1/projects/:projectId` | Rename active project |
| `DELETE` | `/v1/projects/:projectId` | Archive project (`archived_at = now()`) and revoke its active API keys while preserving `request_logs` (`204`) |

### API Keys
| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/projects/:projectId/keys` | List keys (returns `keyPrefix`, never the raw key or hash) |
| `POST` | `/v1/projects/:projectId/keys` | Create key (`name`, `rateLimitRpm?`, `monthlyBudgetUsd?`). Raw `key` is returned **once** here. |
| `DELETE` | `/v1/projects/:projectId/keys/:keyId` | Revoke key (`revoked_at = now()`) |

### Routing / Fallback Rules
| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/catalog/models` | List enabled gateway models (`slug`, `provider`, `inputCostPer1m`, `outputCostPer1m`) for dashboard selectors |
| `GET` | `/v1/projects/:projectId/routing` | List fallback chains for the project |
| `PUT` | `/v1/projects/:projectId/routing` | Replace fallback chain for a `requestedModel` (`targetModels` must be unique) |
| `DELETE` | `/v1/projects/:projectId/routing?requestedModel=...` | Remove fallback chain for a `requestedModel` (`204`) |

---

## 5. Usage & Cost Analytics Endpoints (Dashboard Session Auth)

Query parameters supported on all three endpoints:
- `projectId` (required)
- `from` / `to` (ISO-8601 UTC dates, defaults to last 7 days)
- `apiKeyId` (optional filter; must belong to the specified `projectId`, otherwise returns `400 VALIDATION_ERROR`)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/usage/summary` | Totals: requests, tokens, `costUsd`, cache hit rate, error rate (status `>= 400`, excluding `499` client disconnects), avg latency |
| `GET` | `/v1/usage/timeseries` | Bucketed chart data (`interval=hour\|day`, `errors` excludes `499`) for Recharts |
| `GET` | `/v1/usage/logs` | Paginated request logs (`limit`, `cursor`, includes `usageEstimated`) |

### `GET /v1/usage/timeseries`
`interval` is `hour` or `day` (default `day`). Buckets are aligned to UTC and every bucket in the range is returned, with zeros for periods that had no traffic. A range may contain at most 1,000 buckets and `from` must be before `to`.
```json
{
  "data": [
    {
      "bucket": "2026-12-27T00:00:00.000Z",
      "requests": 3,
      "totalTokens": 360,
      "costUsd": "0.000120",
      "errors": 1,
      "cacheHits": 1
    }
  ],
  "meta": { "interval": "day", "from": "2026-12-20T00:00:00.000Z", "to": "2026-12-27T00:00:00.000Z" }
}
```
