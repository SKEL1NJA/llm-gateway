# LLM Gateway

A self-hosted LLM gateway and usage dashboard that sits between client applications and model providers (Groq, OpenRouter, Gemini). It provides hashed API keys, per-key rate limiting and monthly budgets, response caching, model fallback chains, Server-Sent Events (SSE) streaming, and asynchronous cost/usage logging.

**Live demo:** https://llm-gateway-five-lemon.vercel.app

## Features

- **OpenAI-compatible API** (`/v1/chat/completions`, `/v1/models`) with structured `X-Request-Id` tracing and a consistent error format.
- **Hashed API keys** — only SHA-256 hashes and short visible prefixes (`lgw_live_...`) are stored in PostgreSQL; raw keys are returned once at creation.
- **Rate limiting & budgets** — per-key requests-per-minute (RPM) limits in Redis and optional UTC monthly USD spend caps.
- **Caching** — Redis response caching per project for non-streaming requests (`X-Cache: HIT` / `MISS`).
- **Model fallback chains** — configurable priority routing per project (`X-Served-Model` indicates which model answered).
- **Streaming (SSE)** — live token streaming with backpressure handling, upstream cancellation on client disconnect, and usage tracking (with marked token estimation if a stream ends before usage arrives).
- **Async cost & usage logging** — BullMQ worker writes request logs to PostgreSQL with a direct database fallback if enqueueing fails.
- **Dashboard auth & hardening** — `HttpOnly` opaque session cookies stored hashed in Redis, double-submit `X-CSRF-Token` protection, per-IP login rate limiting, and `ALLOW_PUBLIC_REGISTRATION` toggle.
- **Usage dashboard** — React UI with project/key/routing management, summary metrics, time-series charts, and paginated request logs.

## Architecture

```mermaid
flowchart LR
  Client["Client App"] --> API["Fastify API (apps/api)"]
  Dashboard["React Dashboard (apps/web)"] --> API
  API --> Redis["Redis (Rate Limit, Cache, Sessions, Queue)"]
  API --> Providers["LLM Providers (Groq / OpenRouter / Gemini)"]
  API --> PG["PostgreSQL (Prisma)"]
  Redis --> Worker["BullMQ Worker"]
  Worker --> PG
```

In production, Vercel serves the React SPA and proxies `/v1/*` and `/health/*` to the Render API so cookies and CSRF checks remain same-origin.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Backend | Node.js, TypeScript, Fastify, Zod, Pino |
| Data & Queues | PostgreSQL, Prisma, Redis (`ioredis`), BullMQ |
| Frontend | React, Vite, Tailwind CSS, TanStack Query, Recharts, React Router |
| Testing & CI | Vitest, k6, Docker Compose, GitHub Actions |
| Hosting | Vercel (web), Render (API & Key Value), Neon (PostgreSQL) |

## Repository Layout

```text
llm-gateway/
├── apps/
│   ├── api/          # Fastify API, Prisma schema/migrations, BullMQ worker, tests
│   └── web/          # React dashboard, Vite config, Vercel proxy rewrites
├── docs/             # Architecture, API contract, database schema, load testing
├── load-tests/       # k6 load test scripts
├── docker-compose.yml
└── .env.example
```

## Local Development (Windows / PowerShell)

### Prerequisites
- Node.js 20+
- Docker Desktop (for local PostgreSQL and Redis)

### Setup

1. **Install dependencies**
   ```powershell
   npm install
   ```

2. **Configure environment variables**
   ```powershell
   Copy-Item .env.example .env
   ```
   Add at least one provider key (`GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `GEMINI_API_KEY`) to `.env`.

3. **Start PostgreSQL and Redis**
   ```powershell
   docker compose up -d
   ```

4. **Run database migrations and seed models**
   ```powershell
   npm run db:generate --workspace=apps/api
   npm run db:migrate --workspace=apps/api
   npm run db:seed --workspace=apps/api
   ```

5. **Run the API and dashboard** (in separate terminals)
   ```powershell
   npm run dev:api
   ```
   ```powershell
   npm run dev:web
   ```
   - API: `http://localhost:3000`
   - Dashboard: `http://localhost:5173` (proxies `/v1` and `/health` to the API)

## Environment Variables

See [.env.example](.env.example) for the complete list:

| Variable | Description | Default |
| --- | --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` | `development` |
| `PORT` | API HTTP port | `3000` |
| `LOG_LEVEL` | Pino log level | `info` |
| `DATABASE_URL` | PostgreSQL connection URL (use pooled URL in production runtime, direct URL for migrations) | — |
| `REDIS_URL` | Redis connection URL | — |
| `CORS_ORIGIN` | Allowed dashboard origin (exact match, no trailing slash) | — |
| `ALLOW_PUBLIC_REGISTRATION` | Set `false` in production to disable `POST /v1/auth/register` | `true` |
| `TRUST_PROXY` | Set `true` behind reverse proxies so `request.ip` reflects the client IP | `false` |
| `GROQ_API_KEY` | Optional Groq API key | — |
| `OPENROUTER_API_KEY` | Optional OpenRouter API key | — |
| `GEMINI_API_KEY` | Optional Gemini API key | — |
| `ENABLE_MOCK_PROVIDER` | Must remain `false` in production (enforced at startup) | `false` |
| `MOCK_PROVIDER_LATENCY_MS` | Artificial latency for mock provider in dev/load tests | `0` |

## Testing & Verification

```powershell
# Typecheck
npm run typecheck:api
npm run typecheck:web

# Unit & integration tests
npm run test:api
npm run test:web

# Production builds
npm run build:api
npm run build:web
```

For k6 load testing instructions, see [docs/load-testing.md](docs/load-tests.md).

## Deployment

- **PostgreSQL (Neon):** Run `npm run db:migrate:deploy --workspace=apps/api` and `npm run db:seed:prod --workspace=apps/api` against the **direct (unpooled)** URL; configure the **pooled** URL as `DATABASE_URL` on Render.
- **Redis (Render Key Value):** Free tier works with BullMQ without command-cap issues (unlike capped serverless Redis plans).
- **API (Render Web Service):**
  - Build command: `npm ci --include=dev && npm run db:generate --workspace=apps/api && npm run build:api`
  - Start command: `npm run start --workspace=apps/api`
  - Health check path: `/health/live`
  - Set `NODE_ENV=production`, `TRUST_PROXY=true`, `ALLOW_PUBLIC_REGISTRATION=false`, `ENABLE_MOCK_PROVIDER=false`, and `CORS_ORIGIN` to the Vercel URL.
- **Web (Vercel):** Root directory `apps/web`, framework preset `Vite`. [apps/web/vercel.json](apps/web/vercel.json) proxies `/v1/*` and `/health/*` to the Render API and rewrites SPA routes to `/index.html`.

## Documentation

- [Architecture Overview](docs/architecture.md)
- [API Contract](docs/api-contract.md)
- [Database Schema](docs/database-schema.md)
- [Load Testing](docs/load-testing.md)

## Known Limitations

- **Soft monthly budget enforcement:** Monthly USD caps are checked against `request_logs` before upstream calls; concurrent requests near the cap can briefly overshoot due to async logging.
- **Archived project history:** Archiving a project revokes its active keys and preserves `request_logs`, but archived projects are hidden from dashboard and management endpoints.
- **Ephemeral free-tier Redis:** Free Render Key Value stores data in memory without disk persistence or `noeviction`. A restart clears active sessions, queued usage logs not yet written to PostgreSQL, rate-limit counters, and cached responses (persisted logs in Neon PostgreSQL are unaffected).
