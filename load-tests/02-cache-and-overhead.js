import http from "k6/http";
import { check, fail } from "k6";
import { Counter, Trend } from "k6/metrics";
import {
  createLoadTestContext,
  getHeader,
  teardownLoadTestContext,
} from "./helpers.js";

const healthBaselineLatency = new Trend("gateway_health_baseline_ms", true);
const unloadedHitLatency = new Trend("gateway_unloaded_hit_ms", true);
const unloadedMissLatency = new Trend("gateway_unloaded_miss_ms", true);
const cacheHitLatency = new Trend("gateway_cache_hit_ms", true);
const cacheMissLatency = new Trend("gateway_cache_miss_ms", true);

const healthBaselineReqs = new Counter("gateway_health_baseline_reqs");
const unloadedHitReqs = new Counter("gateway_unloaded_hit_reqs");
const unloadedMissReqs = new Counter("gateway_unloaded_miss_reqs");
const cacheHitReqs = new Counter("gateway_cache_hit_reqs");
const cacheMissReqs = new Counter("gateway_cache_miss_reqs");

const CACHED_PROMPT =
  "Explain what an LLM gateway cache hit does in one short sentence.";

export const options = {
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  scenarios: {
    unloaded_hit: {
      executor: "constant-vus",
      exec: "runUnloadedCacheHit",
      vus: 1,
      duration: "5s",
      startTime: "0s",
      gracefulStop: "1s",
    },
    unloaded_miss: {
      executor: "constant-vus",
      exec: "runUnloadedCacheMiss",
      vus: 1,
      duration: "5s",
      startTime: "6s",
      gracefulStop: "1s",
    },
    health_baseline: {
      executor: "constant-vus",
      exec: "runHealthBaseline",
      vus: 20,
      duration: "10s",
      startTime: "13s",
      gracefulStop: "2s",
    },
    cache_hit: {
      executor: "constant-vus",
      exec: "runCacheHit",
      vus: 20,
      duration: "15s",
      startTime: "25s",
      gracefulStop: "3s",
    },
    cache_miss: {
      executor: "constant-vus",
      exec: "runCacheMiss",
      vus: 20,
      duration: "15s",
      startTime: "43s",
      gracefulStop: "3s",
    },
  },
  thresholds: {
    http_req_failed: ["rate==0"],
    checks: ["rate==1"],
    gateway_unloaded_hit_ms: ["p(95)<50"],
    gateway_unloaded_miss_ms: ["p(95)<80"],
    gateway_health_baseline_ms: ["p(95)<50"],
    gateway_cache_hit_ms: ["p(95)<150"],
    gateway_cache_miss_ms: ["p(95)<250"],
  },
};

export function setup() {
  const context = createLoadTestContext({
    label: "cache-overhead",
    keyCount: 40,
    rateLimitRpm: 10000,
  });

  const warmRes = http.post(
    `${context.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: context.model,
      messages: [{ role: "user", content: CACHED_PROMPT }],
      temperature: 0.2,
      stream: false,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${context.apiKeys[0]}`,
      },
    },
  );

  if (warmRes.status !== 200 || getHeader(warmRes, "X-Cache") !== "MISS") {
    fail(
      `Cache warm-up failed (HTTP ${warmRes.status}, X-Cache=${getHeader(warmRes, "X-Cache")})`,
    );
  }

  return context;
}

export function runUnloadedCacheHit(data) {
  const res = http.post(
    `${data.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: data.model,
      messages: [{ role: "user", content: CACHED_PROMPT }],
      temperature: 0.2,
      stream: false,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.apiKeys[0]}`,
      },
    },
  );

  unloadedHitLatency.add(res.timings.duration);
  unloadedHitReqs.add(1);

  check(res, {
    "unloaded hit status 200": (r) => r.status === 200,
    "unloaded hit X-Cache is HIT": (r) => getHeader(r, "X-Cache") === "HIT",
  });
}

export function runUnloadedCacheMiss(data) {
  const uniquePrompt = `Unloaded miss iter=${__ITER} ts=${Date.now()}`;

  const res = http.post(
    `${data.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: data.model,
      messages: [{ role: "user", content: uniquePrompt }],
      temperature: 0.2,
      stream: false,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.apiKeys[1]}`,
      },
    },
  );

  unloadedMissLatency.add(res.timings.duration);
  unloadedMissReqs.add(1);

  check(res, {
    "unloaded miss status 200": (r) => r.status === 200,
    "unloaded miss X-Cache is MISS": (r) => getHeader(r, "X-Cache") === "MISS",
  });
}

export function runHealthBaseline(data) {
  const res = http.get(`${data.baseUrl}/health/live`);
  healthBaselineLatency.add(res.timings.duration);
  healthBaselineReqs.add(1);

  check(res, {
    "health baseline 200": (r) => r.status === 200,
  });
}

export function runCacheHit(data) {
  const apiKey = data.apiKeys[(__VU + __ITER) % data.apiKeys.length];

  const res = http.post(
    `${data.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: data.model,
      messages: [{ role: "user", content: CACHED_PROMPT }],
      temperature: 0.2,
      stream: false,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
    },
  );

  cacheHitLatency.add(res.timings.duration);
  cacheHitReqs.add(1);

  check(res, {
    "cache hit status 200": (r) => r.status === 200,
    "cache hit X-Cache is HIT": (r) => getHeader(r, "X-Cache") === "HIT",
  });
}

export function runCacheMiss(data) {
  const apiKey = data.apiKeys[(__VU + __ITER) % data.apiKeys.length];
  const uniquePrompt = `Uncached prompt vu=${__VU} iter=${__ITER} ts=${Date.now()}`;

  const res = http.post(
    `${data.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: data.model,
      messages: [{ role: "user", content: uniquePrompt }],
      temperature: 0.2,
      stream: false,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
    },
  );

  cacheMissLatency.add(res.timings.duration);
  cacheMissReqs.add(1);

  check(res, {
    "cache miss status 200": (r) => r.status === 200,
    "cache miss X-Cache is MISS": (r) => getHeader(r, "X-Cache") === "MISS",
  });
}

export function teardown(data) {
  teardownLoadTestContext(data);
}
