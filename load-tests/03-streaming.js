import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import {
  createLoadTestContext,
  getHeader,
  teardownLoadTestContext,
} from "./helpers.js";

const unloadedStreamTtfb = new Trend("gateway_unloaded_stream_ttfb_ms", true);
const unloadedStreamTotal = new Trend("gateway_unloaded_stream_total_ms", true);
const concurrentStreamTtfb = new Trend("gateway_stream_ttfb_ms", true);
const concurrentStreamTotal = new Trend("gateway_stream_total_ms", true);

const unloadedStreamReqs = new Counter("gateway_unloaded_stream_reqs");
const concurrentStreamReqs = new Counter("gateway_stream_reqs");

const STREAM_PROMPT =
  "Stream a short explanation of Server-Sent Events in an LLM gateway.";

export const options = {
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  scenarios: {
    unloaded_stream: {
      executor: "constant-vus",
      exec: "runUnloadedStream",
      vus: 1,
      duration: "5s",
      startTime: "0s",
      gracefulStop: "2s",
    },
    concurrent_stream: {
      executor: "constant-vus",
      exec: "runConcurrentStream",
      vus: 20,
      duration: "15s",
      startTime: "7s",
      gracefulStop: "3s",
    },
  },
  thresholds: {
    http_req_failed: ["rate==0"],
    checks: ["rate==1"],
    gateway_unloaded_stream_ttfb_ms: ["p(95)<80"],
    gateway_unloaded_stream_total_ms: ["p(95)<100"],
    gateway_stream_ttfb_ms: ["p(95)<250"],
    gateway_stream_total_ms: ["p(95)<250"],
  },
};

export function setup() {
  return createLoadTestContext({
    label: "streaming",
    keyCount: 40,
    rateLimitRpm: 10000,
  });
}

function sendStreamRequest(data, apiKey) {
  const res = http.post(
    `${data.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: data.model,
      messages: [{ role: "user", content: STREAM_PROMPT }],
      temperature: 0.2,
      stream: true,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
    },
  );

  check(res, {
    "stream status 200": (r) => r.status === 200,
    "content-type is text/event-stream": (r) =>
      String(getHeader(r, "Content-Type") || "").includes("text/event-stream"),
    "stream bypasses cache (X-Cache is MISS)": (r) =>
      getHeader(r, "X-Cache") === "MISS",
    "SSE body contains streamed tokens": (r) =>
      typeof r.body === "string" &&
      r.body.includes("Mock ") &&
      r.body.includes("streaming "),
    "SSE body includes usage and [DONE]": (r) =>
      typeof r.body === "string" &&
      r.body.includes('"usage"') &&
      r.body.includes("data: [DONE]"),
  });

  return res;
}

export function runUnloadedStream(data) {
  const res = sendStreamRequest(data, data.apiKeys[0]);
  unloadedStreamTtfb.add(res.timings.waiting);
  unloadedStreamTotal.add(res.timings.duration);
  unloadedStreamReqs.add(1);
}

export function runConcurrentStream(data) {
  const apiKey = data.apiKeys[(__VU + __ITER) % data.apiKeys.length];
  const res = sendStreamRequest(data, apiKey);
  concurrentStreamTtfb.add(res.timings.waiting);
  concurrentStreamTotal.add(res.timings.duration);
  concurrentStreamReqs.add(1);
}

export function teardown(data) {
  sleep(2);

  const authHeaders = {
    Cookie: `lgw_session=${data.sessionCookie}; lgw_csrf=${data.csrfToken}`,
  };

  const summaryRes = http.get(
    `${data.baseUrl}/v1/usage/summary?projectId=${data.projectId}`,
    { headers: authHeaders },
  );

  check(summaryRes, {
    "BullMQ logged streamed requests and tokens": (r) =>
      r.status === 200 &&
      Number(r.json("data.totalRequests")) > 0 &&
      Number(r.json("data.totalTokens")) > 0 &&
      Number(r.json("data.costUsd")) > 0 &&
      Number(r.json("data.cacheHitRate")) === 0,
  });

  const logsRes = http.get(
    `${data.baseUrl}/v1/usage/logs?projectId=${data.projectId}&limit=1`,
    { headers: authHeaders },
  );

  check(logsRes, {
    "latest request_log marked isStream=true and usageEstimated=false": (r) =>
      r.status === 200 &&
      r.json("data.0.isStream") === true &&
      r.json("data.0.usageEstimated") === false,
  });

  teardownLoadTestContext(data);
}
