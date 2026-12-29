# Database Schema

We use **PostgreSQL** managed by **Prisma** migrations. Every table uses a UUID primary key and UTC timestamps (`created_at`, `updated_at`).

## Entity Relationship Diagram

```mermaid
erDiagram
  USERS ||--o{ PROJECTS : owns
  PROJECTS ||--o{ API_KEYS : has
  PROJECTS ||--o{ ROUTING_RULES : configures
  PROJECTS ||--o{ REQUEST_LOGS : records
  API_KEYS ||--o{ REQUEST_LOGS : authenticates
  MODELS ||--o{ REQUEST_LOGS : serves
  MODELS ||--o{ ROUTING_RULES : targets
```

## Tables

### 1. `users`
People who can sign in to the React dashboard.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | Default generated UUID |
| `email` | `VARCHAR(255)` | Unique, lowercase |
| `password_hash` | `TEXT` | Salted password hash (Argon2 or bcrypt) |
| `created_at` | `TIMESTAMPTZ` | Default `now()` |
| `updated_at` | `TIMESTAMPTZ` | Auto-updated |

### 2. `projects`
Groups API keys, routing rules, and usage logs together (e.g. "My Chatbot" vs "Internal Tools").

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | Default generated UUID |
| `owner_id` | `UUID` (FK -> `users.id`) | Indexed |
| `name` | `VARCHAR(120)` | e.g. `demo-app` |
| `archived_at` | `TIMESTAMPTZ` | Nullable; when set, the project is archived and hidden from active dashboard views |
| `created_at` | `TIMESTAMPTZ` | Default `now()` |
| `updated_at` | `TIMESTAMPTZ` | Auto-updated |

**Why we archive projects instead of deleting them:**
`request_logs.project_id` uses `ON DELETE RESTRICT` so historical billing and audit logs cannot be wiped out. Archiving (`archived_at = now()`) immediately revokes all active API keys in the project while preserving its request history.

### 3. `api_keys`
Gateway API keys that client apps send in `Authorization: Bearer lgw_...`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | Default generated UUID |
| `project_id` | `UUID` (FK -> `projects.id`) | Indexed |
| `name` | `VARCHAR(120)` | Human label, e.g. `prod-backend` |
| `key_prefix` | `VARCHAR(20)` | Short non-secret preview, e.g. `lgw_live_a1b2` |
| `key_hash` | `CHAR(64)` | Unique SHA-256 hex hash of the full raw key |
| `rate_limit_rpm` | `INTEGER` | Requests per minute allowed for this key (default `60`) |
| `monthly_budget_usd` | `NUMERIC(12, 6)` | Nullable optional UTC calendar-month USD cap enforced by the gateway (`429 BUDGET_EXCEEDED`) |
| `last_used_at` | `TIMESTAMPTZ` | Nullable, updated asynchronously |
| `revoked_at` | `TIMESTAMPTZ` | Nullable; when set, the key stops working |
| `created_at` | `TIMESTAMPTZ` | Default `now()` |

**Why we keep revoked keys instead of deleting them:**
Old rows in `request_logs` still point to `api_keys.id`. Revoking (`revoked_at = now()`) blocks future requests while preserving accurate billing and audit history.

### 4. `models`
Catalog of supported models and their per-token pricing.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | Default generated UUID |
| `slug` | `VARCHAR(120)` | Unique external name, e.g. `llama-3.3-70b-versatile` |
| `provider` | `VARCHAR(60)` | e.g. `groq`, `openrouter`, `gemini`, `ollama` |
| `input_cost_per_1m` | `NUMERIC(12, 6)` | USD per 1M input tokens |
| `output_cost_per_1m` | `NUMERIC(12, 6)` | USD per 1M output tokens |
| `is_enabled` | `BOOLEAN` | Default `true` |
| `created_at` | `TIMESTAMPTZ` | Default `now()` |
| `updated_at` | `TIMESTAMPTZ` | Auto-updated |

### 5. `routing_rules`
Defines the fallback order for a project when a primary model fails or times out.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | Default generated UUID |
| `project_id` | `UUID` (FK -> `projects.id`) | Indexed |
| `requested_model` | `VARCHAR(120)` | Model name the client asks for |
| `target_model_id` | `UUID` (FK -> `models.id`) | Actual model to call |
| `priority` | `INTEGER` | Lower runs first (`1` = primary, `2` = first fallback) |
| `created_at` | `TIMESTAMPTZ` | Default `now()` |

Unique constraint: `(project_id, requested_model, priority)`.

### 6. `request_logs`
Append-only receipt for every LLM request that passes through the gateway. Written asynchronously by the BullMQ worker.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | Default generated UUID |
| `request_id` | `VARCHAR(64)` | Matches `X-Request-Id` header for debugging |
| `project_id` | `UUID` (FK -> `projects.id`) | Indexed with `created_at` |
| `api_key_id` | `UUID` (FK -> `api_keys.id`) | Indexed |
| `requested_model` | `VARCHAR(120)` | What the client asked for |
| `served_model_id` | `UUID` (FK -> `models.id`) | Nullable if request failed before a model answered |
| `status_code` | `INTEGER` | HTTP status returned (`200`, `429`, `502`, etc.) |
| `is_stream` | `BOOLEAN` | Default `false` |
| `cache_hit` | `BOOLEAN` | Default `false` |
| `fallback_used` | `BOOLEAN` | Default `false` |
| `prompt_tokens` | `INTEGER` | Default `0` |
| `completion_tokens` | `INTEGER` | Default `0` |
| `total_tokens` | `INTEGER` | Default `0` |
| `cost_usd` | `NUMERIC(12, 6)` | Calculated from `models` pricing at request time |
| `usage_estimated` | `BOOLEAN` | Default `false`; `true` when token usage was estimated (e.g. interrupted stream without a provider usage chunk) |
| `latency_ms` | `INTEGER` | Total response time in milliseconds |
| `error_code` | `VARCHAR(80)` | Nullable, e.g. `UPSTREAM_STREAM_ERROR`, `CLIENT_DISCONNECTED` |
| `created_at` | `TIMESTAMPTZ` | Default `now()` |

**Important indexes for dashboard speed:**
- `(project_id, created_at DESC)` — fast recent logs and time-range summaries
- `(api_key_id, created_at DESC)` — fast per-key usage views
- `(request_id)` — fast lookup when debugging a single failed request

## Notes on Money & Precision
We use `NUMERIC(12, 6)` for costs instead of floating-point numbers (`FLOAT`) because floating-point math produces tiny rounding errors (like `0.1 + 0.2 = 0.30000000000000004`). We also store `cost_usd` directly on each `request_logs` row so changing a model's price later never rewrites historical spending.
