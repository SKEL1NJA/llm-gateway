# Architecture Overview

An **LLM gateway** sits between your apps and AI model providers (like Groq, OpenRouter, Gemini, or a local Ollama model). Instead of every app talking directly to providers with raw provider keys, every app calls **one single server**—your gateway.

Think of it like a smart reception desk for a building:
- **Checks your badge** (API key authentication, stored as a secure hash)
- **Counts how fast you knock** (rate limiting in Redis so one app can't burn your budget)
- **Hands out photocopies of recent answers** (caching in Redis for identical non-streaming requests)
- **Switches desks if one is busy or down** (model fallback chain)
- **Streams the reply live** (Server-Sent Events / SSE)
- **Writes down the receipt in the background** (cost & usage logging via BullMQ into PostgreSQL)
- **Shows you the bill and charts** (React dashboard)

## High-Level Request Flow

```mermaid
flowchart LR
  Client["Client App"] --> API["Fastify API (apps/api)"]
  Dashboard["React Dashboard (apps/web)"] --> API
  API --> Redis["Redis (Rate Limit, Cache, Queue)"]
  API --> Providers["LLM Providers (Primary / Fallback)"]
  API --> PG["PostgreSQL (Prisma)"]
  Redis --> Worker["BullMQ Worker"]
  Worker --> PG
```

## What Each Tool in Our Stack Does

| Layer | Tool | Why we use it (plain words) |
| --- | --- | --- |
| Language | TypeScript + Node.js | JavaScript with types so bugs are caught before running |
| HTTP server | Fastify | Fast, lightweight web server with clean plugin support |
| Input validation | Zod | Checks incoming JSON matches the shape we expect |
| Database | PostgreSQL | Reliable long-term storage for users, keys, and usage logs |
| Database ORM | Prisma | Lets TypeScript talk to PostgreSQL safely and manages migrations |
| Fast memory store | Redis | Stores rate-limit counters and cached answers in RAM |
| Background jobs | BullMQ | Runs slow tasks (like saving usage logs) without slowing down replies |
| Logging | Pino | Writes structured JSON logs that are easy to search and debug |
| Frontend | React + Vite + Tailwind + shadcn/ui | Fast, clean dashboard UI |
| Data fetching & charts | TanStack Query + Recharts | Keeps dashboard data fresh and draws usage/cost charts |
| Testing | Vitest + k6 | Unit/integration tests (Vitest) and load/stress tests (k6) |
| Containers & CI | Docker + GitHub Actions | Runs Postgres/Redis locally and auto-checks code on every push |

## Backend Layering (Industry Standard)

Inside `apps/api/src/`, each feature follows three clear layers:

1. **Routes (`routes/`)**: Receive HTTP requests, validate input with Zod, call a service, and return the HTTP response. No business logic or SQL here.
2. **Services (`services/`)**: Hold the business rules—checking keys, enforcing rate limits, reading/writing cache, running model fallback, and calculating token costs.
3. **Repositories / Data Access (`repositories/`)**: The only layer that talks to Prisma/PostgreSQL.

Cross-cutting pieces live in focused folders:
- `plugins/` — Fastify plugins (error handler, request ID, Pino logger, CORS, rate limit)
- `providers/` — One small adapter per LLM provider behind a shared interface
- `queues/` — BullMQ queue definitions and background log worker
- `lib/` — Shared helpers (env config loader, hashing, error classes, Redis/Prisma clients)

## Proposed Folder Structure

```text
llm-gateway/
├── .github/
│   └── workflows/
│       └── ci.yml                # Runs typecheck, lint, and tests on push/PR
├── apps/
│   ├── api/                      # Backend (Fastify + TypeScript)
│   │   ├── prisma/
│   │   │   ├── schema.prisma     # Database tables and relations
│   │   │   ├── migrations/       # Versioned SQL migrations
│   │   │   └── seed.ts           # Seeds default models and pricing
│   │   ├── src/
│   │   │   ├── config/           # Env parsing with Zod
│   │   │   ├── lib/              # Prisma, Redis, crypto/hashing, errors
│   │   │   ├── plugins/          # Request ID, error handler, auth hooks
│   │   │   ├── providers/        # Provider adapters (OpenAI-compatible, etc.)
│   │   │   ├── queues/           # BullMQ queue + usage log worker
│   │   │   ├── repositories/     # Database access only (Prisma calls)
│   │   │   ├── routes/           # Versioned HTTP routes (/v1/...)
│   │   │   ├── services/         # Business logic
│   │   │   ├── app.ts            # Builds the Fastify app (easy to test)
│   │   │   └── server.ts         # Starts the HTTP server
│   │   ├── tests/                # Vitest unit & integration tests
│   │   ├── package.json
│   │   └── tsconfig.json
│   └── web/                      # Frontend dashboard (React + Vite)
│       ├── src/
│       │   ├── api/              # Typed fetch client + TanStack Query hooks
│       │   ├── components/       # Reusable UI & shadcn/ui components
│       │   ├── pages/            # Login, Overview, API Keys, Logs, Settings
│       │   ├── lib/              # Formatting & chart helpers
│       │   ├── App.tsx
│       │   └── main.tsx
│       ├── index.html
│       ├── package.json
│       └── tsconfig.json
├── docs/                         # Architecture, schema, and API docs
├── load-tests/                   # k6 performance test scripts
├── docker-compose.yml            # Local PostgreSQL + Redis
├── .env.example                  # Template with placeholder env vars
├── .gitignore
├── package.json                  # Workspace scripts
└── README.md
```

## Key Design Decisions

- **Async usage logging with fallback:** After finishing a request (or stream), the API pushes a small job to BullMQ in Redis so a slow database write never delays a user's LLM answer. If enqueueing to Redis fails, the gateway catches the rejection, logs a structured error, and falls back to writing the usage row directly to PostgreSQL.
- **Hashed API keys:** We never store raw gateway API keys in the database—only a SHA-256 hash and a short visible prefix (like `lgw_live_a1b2`) so the user can recognize which key is which.
- **Consistent streaming and caching:** Non-streaming requests can be cached in Redis per project using a hash of the project ID, model, messages, and generation parameters. Streaming requests bypass the cache, stream SSE chunks with backpressure handling and upstream cancellation on client disconnect, and parse SSE usage chunks (falling back to marked token estimation when a stream terminates before usage arrives).
- **Free local development:** Everything runs free on Windows using Docker Compose (PostgreSQL + Redis), free-tier LLM provider keys or local Ollama, and free GitHub Actions.

## Known Limitations

- **Soft monthly budget enforcement:** Monthly USD caps are checked against `request_logs` before upstream calls. Because usage rows are logged asynchronously, concurrent requests near the cap can briefly overshoot it (a strict hard cap would require pre-request reservations in Redis).
- **Archived project history in the dashboard:** Archiving a project revokes its active API keys and preserves all `request_logs` in PostgreSQL, but archived projects are hidden from the dashboard and return `404` on management and usage endpoints.
- **Possible duplicate log on rare queue errors:** If Redis accepts a BullMQ job right before a network error causes `queue.add()` to reject, the direct PostgreSQL fallback write could log the same request twice.
- **Ephemeral Redis on free hosting:** Deploying with free Render Key Value means data is kept in memory only with no disk persistence and without a `noeviction` policy. A Redis restart clears active sessions, queued usage logs not yet written to Postgres, rate-limit counters, and cached responses (completed `request_logs` in Neon Postgres are unaffected).
