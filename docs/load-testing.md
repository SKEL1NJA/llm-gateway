# Load Testing & Gateway Benchmarks

We load-test the gateway with **Grafana k6** against an in-memory **mock LLM provider** (`provider: "mock"`). Using an isolated `0 ms` mock provider instead of real external LLM APIs lets us measure the gateway's own throughput, tail latency, caching, SSE streaming, and Redis rate limiting without burning provider quotas or mixing external internet/GPU latency into our numbers.

---

## Safety Guards on the Mock Provider

The mock provider (`apps/api/src/providers/mock.provider.ts`) cannot be used accidentally in production:

1. **Disabled by default:** `ENABLE_MOCK_PROVIDER` defaults to `false`.
2. **Blocked in production:** Zod environment validation (`apps/api/src/config/env.ts`) throws a startup error if `ENABLE_MOCK_PROVIDER=true` when `NODE_ENV=production`.
3. **Provider isolation:** When `ENABLE_MOCK_PROVIDER=true` in `development` or `test`, `createProviderRegistry` registers **only** `"mock"` and skips `groq`, `openrouter`, and `gemini`—so zero requests can ever leave the machine even if real API keys exist in `.env`.
4. **Clean database state:** `npm run loadtest:prepare` enables the `mock/load-test` model row only for benchmarking, and `npm run loadtest:cleanup` disables it (`is_enabled = false`) and removes temporary `@loadtest.local` users, projects, keys, and `request_logs` rows afterward.

---

## Benchmark Environment & Laptop Specs

All numbers below were recorded locally on a single machine running Fastify, k6, BullMQ, and Docker containers together:

| Component | Specification |
| --- | --- |
| **CPU** | AMD Ryzen 7 5700U with Radeon Graphics (8 cores / 16 logical threads, `x64`) |
| **Memory** | 16 GB physical RAM (13.83 GiB OS-usable after Radeon iGPU reservation) |
| **Operating System** | Windows 11 Pro (`10.0.26300`) |
| **Node.js & Server** | Node.js `v24.15.0`, compiled TypeScript (`dist/server.js`), Fastify `5.3.x`, `NODE_ENV=test`, `LOG_LEVEL=warn` |
| **Load Generator** | Grafana `k6 v2.4.0` (`go1.26.11`, `windows/amd64`) targeting `http://127.0.0.1:3000` |
| **Database & Cache** | `postgres:16-alpine` + `redis:7-alpine` in Docker Compose on Windows, with the in-process BullMQ usage-log worker active |
| **Mock Provider Delay** | `MOCK_PROVIDER_LATENCY_MS=0` (instant in-memory JSON completions and 7-frame SSE streams) |

### Why we benchmark the compiled server on `127.0.0.1` with `LOG_LEVEL=warn`
- **`npm run dev:api` vs compiled build:** Development mode runs `tsx watch` and `pino-pretty`, which formats and prints two colorized lines to the Windows console per request. Under load, terminal stdout becomes the bottleneck. Running `dist/server.js` with `NODE_ENV=test` and `LOG_LEVEL=warn` measures real gateway performance without editing `.env`.
- **`127.0.0.1` vs `localhost`:** Fastify binds IPv4 (`0.0.0.0:3000`). Targeting `127.0.0.1` directly avoids Windows IPv6 (`::1`) loopback resolution stalls in Go HTTP clients.

---

## How to Run the Benchmarks (PowerShell)

Open **two PowerShell terminals** in the repository root (`C:\dev\llm-gateway`).

### Terminal 1 — Start backing services and the load-test server
```powershell
docker compose up -d
npm run loadtest:prepare
npm run loadtest:server
```

### Terminal 2 — Run each k6 test one at a time
*(If `k6` is not in your current PowerShell `PATH` yet, replace `k6` with `& "C:\Program Files\k6\k6.exe"`.)*

```powershell
# 1. Smoke test (1 VU, 5 requests — verifies end-to-end wiring)
k6 run load-tests/01-smoke.js

# 2. Gateway overhead, cache hits, and cache misses (1 VU + 20 VUs)
k6 run load-tests/02-cache-and-overhead.js

# 3. SSE streaming TTFB, completion latency, and async usage logging (1 VU + 20 VUs)
k6 run load-tests/03-streaming.js

# 4. Concurrent Redis rate-limiting burst (30 VUs, 200 requests against a 25 RPM key)
k6 run load-tests/04-rate-limit.js
```

### Clean up when finished
Press `Ctrl+C` in Terminal 1 to stop the load-test server, then disable `mock/load-test` and remove temporary `@loadtest.local` rows:

```powershell
npm run loadtest:cleanup
```

---

## How to Read `k6` Output

- **`VUs` (Virtual Users):** Concurrent simulated clients running loops in parallel.
- **`med` (`p50`), `p95`, `p99`:** Latency percentiles. `med` is the middle request; `p95 = 39.97 ms` means **95% of requests finished in 39.97 ms or less** (only the slowest 5% took longer). Percentiles expose tail spikes that averages hide.
- **`waiting` (TTFB — Time to First Byte):** Time until the client receives HTTP headers and the first response bytes—critical for streaming chat UX.
- **`thresholds`:** Automated pass/fail SLO assertions (for example, `http_req_failed: ["rate==0"]` and `checks: ["rate==1"]`).
- **Multi-scenario Counter rates:** In scripts with multiple sequential scenarios, k6's raw Counter `/s` column divides by the *entire script runtime*. Dividing each phase's request count by its own scenario duration (`5s`, `10s`, or `15s`) gives the true sustained `req/s` reported below.

---

## Recorded Results

### 1. Smoke Test (`load-tests/01-smoke.js`)
- **Workload:** `1 VU`, `5` non-streaming iterations (+ `setup` auth/project/key creation and `teardown` project archive).
- **Result:** `21 / 21` checks passed (`100.00%`), `0.00%` failed requests, `med = 28.94 ms`, `p95 = 88.31 ms` (including `setup` password hashing).

---

### 2. Gateway Delay, Cache Hits & Cache Misses (`load-tests/02-cache-and-overhead.js`)

Runs 5 non-overlapping sequential phases across **92,838 HTTP requests** (`111,444 / 111,444` checks passed, `0.00%` HTTP errors) using a 40-key pool (`400,000 RPM` project capacity) so rate limits do not interfere with cache benchmarks:

| Scenario | VUs & Window | Requests | Sustained Rate | `avg` | `min` | `med` (`p50`) | `p90` | `p95` | `p99` | `max` |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Unloaded Cache Hit** | `1 VU` (`5s`) | 588 | **117.6 req/s** | 8.23 ms | 6.23 ms | **8.03 ms** | 9.18 ms | **9.80 ms** | 13.18 ms | 16.85 ms |
| **Unloaded Cache Miss** | `1 VU` (`5s`) | 330 | **66.0 req/s** | 15.01 ms | 12.46 ms | **14.49 ms** | 17.64 ms | **18.81 ms** | 22.10 ms | 23.66 ms |
| **Raw HTTP (`/health/live`)** | `20 VUs` (`10s`) | 74,139 | **7,413.9 req/s** | 2.56 ms | 0.00 ms | **2.33 ms** | 3.99 ms | **4.63 ms** | 6.38 ms | 51.96 ms |
| **Cache Hit Under Load** | `20 VUs` (`15s`) | 10,677 | **711.8 req/s** | 27.79 ms | 14.69 ms | **26.14 ms** | 36.67 ms | **39.97 ms** | 49.05 ms | 78.50 ms |
| **Cache Miss Under Load** | `20 VUs` (`15s`) | 7,057 | **470.5 req/s** | 42.28 ms | 27.48 ms | **40.91 ms** | 49.75 ms | **53.05 ms** | 59.58 ms | 78.66 ms |

#### Key Takeaways
- **How much delay the gateway adds (`1 VU`, `0 ms` mock provider):**
  - **Uncached full pipeline (`14.49 ms` median, `18.81 ms` p95):** Includes localhost HTTP, SHA-256 API key hashing, PostgreSQL `api_keys` + `routing_rules` + `models` queries over Docker Desktop's Windows network bridge, Redis rate-limit `INCR`, Zod validation, Redis cache miss + `SET EX 300` write, token cost math, and BullMQ usage-log enqueue. Against a real 500–2,000 ms upstream LLM call, gateway overhead is **~1–3%**.
  - **Cached response (`8.03 ms` median, `9.80 ms` p95):** Serving from Redis skips routing/model SQL lookups and cuts a typical 1,000 ms LLM call by **>120x** at `$0` provider spend.
- **Cache Hit vs. Cache Miss under `20 VU` concurrency:**
  - Cache hits delivered **51% higher throughput** (`711.8 req/s` vs. `470.5 req/s`) and **36% lower median latency** (`26.14 ms` vs. `40.91 ms`), while the background BullMQ worker concurrently persisted thousands of `request_logs` rows into PostgreSQL with zero errors.
- **Queueing under saturation (Little's Law):**
  - At `20 VUs` with `0s` think-time, 20 requests are continuously queued across a single Node.js event loop and local Docker TCP connections (`711.8 req/s × 0.0278 s ≈ 19.8 VUs`), explaining the difference between `1 VU` (`8.03 ms`) and saturated `20 VU` (`26.14 ms`) latency.

---

### 3. SSE Streaming (`load-tests/03-streaming.js`)

Tests `POST /v1/chat/completions` with `stream: true` across **5,936 complete 7-frame SSE streams** (`29,683 / 29,683` checks passed, `0.00%` errors, `10 MB` received):

| Metric | VUs & Window | Streams | Sustained Rate | `avg` | `min` | `med` (`p50`) | `p90` | `p95` | `p99` | `max` |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Unloaded Stream — TTFB** | `1 VU` (`5s`) | 388 | **77.6 streams/s** | 11.97 ms | 9.58 ms | **11.70 ms** | 13.03 ms | **13.53 ms** | 15.80 ms | 38.91 ms |
| **Unloaded Stream — Total** | `1 VU` (`5s`) | 388 | **77.6 streams/s** | 12.53 ms | 10.24 ms | **12.28 ms** | 13.49 ms | **14.04 ms** | 16.41 ms | 39.59 ms |
| **Concurrent Stream — TTFB** | `20 VUs` (`15s`) | 5,548 | **369.9 streams/s** | 53.41 ms | 29.88 ms | **50.61 ms** | 64.23 ms | **75.54 ms** | 102.35 ms | 295.00 ms |
| **Concurrent Stream — Total** | `20 VUs` (`15s`) | 5,548 | **369.9 streams/s** | 53.64 ms | 29.88 ms | **50.80 ms** | 64.56 ms | **75.99 ms** | 102.68 ms | 295.73 ms |

#### Key Takeaways
- **Sub-millisecond SSE framing & usage parsing (`0.58 ms`):** Unloaded TTFB (`11.70 ms`) vs. full stream completion (`12.28 ms`) shows that backpressure piping (`pipeStreamWithBackpressure`) and live SSE token-usage tracking (`createSseUsageTracker`) add **`0.58 ms`** across an entire 7-frame stream.
- **Cache bypass verified:** Sending the exact same prompt across all 5,936 streams returned `X-Cache: MISS` (`cacheHitRate: 0`) every time, and `unloaded_stream` (`12.28 ms`) finished ~2.2 ms faster than an unloaded non-streaming cache miss (`14.49 ms`) because streaming skips Redis cache `GET` and `SET` round-trips.
- **Accurate async stream billing:** `teardown()` queried `/v1/usage/summary` and `/v1/usage/logs`, confirming BullMQ persisted real token counts and USD costs with `isStream = true` and `usageEstimated = false`.

---

### 4. Redis Rate Limiting Under Concurrent Burst (`load-tests/04-rate-limit.js`)

Fires **200 requests across 30 concurrent VUs in `0.5 seconds`** (~400 req/s instantaneous burst) at a single API key configured with `rateLimitRpm = 25` (`577 / 577` checks passed, `0.00%` unexpected HTTP failures):

| Outcome | Expected | Actual | `avg` | `min` | `med` (`p50`) | `p90` | `p95` | `p99` | `max` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Allowed (`200 OK`)** | **25** | **25** | 243.62 ms | 169.26 ms | **235.60 ms** | 283.52 ms | **301.32 ms** | 306.09 ms | 306.20 ms |
| **Rejected (`429 RATE_LIMIT_EXCEEDED`)** | **175** | **175** | 46.54 ms | 20.03 ms | **39.44 ms** | 58.57 ms | **59.15 ms** | 226.23 ms | 226.23 ms |

#### Key Takeaways
- **Exact atomic enforcement (zero race-condition leakage):** Despite 30 VUs hitting the key simultaneously, atomic Redis `INCR` allowed **exactly 25** requests and blocked **all 175** excess requests.
- **Fast `429` short-circuiting (`39.44 ms` median, `59.15 ms` p95):** While the initial wave of 30 cold concurrent sockets ran the full gateway pipeline (`235.60 ms` median for the 25 allowed requests), excess requests short-circuited immediately after Redis `INCR`—nearly **6x faster**—protecting monthly budget queries, Redis cache, routing lookups, upstream providers, and BullMQ.
- **Clean audit logs:** Every `429` returned `X-RateLimit-Remaining: 0` and `{ error: { code: "RATE_LIMIT_EXCEEDED", requestId } }` matching `X-Request-Id`, and `/v1/usage/summary` verified that **only the 25 allowed requests** were recorded in `request_logs`.
