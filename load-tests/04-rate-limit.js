import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import {
  createLoadTestContext,
  getHeader,
  teardownLoadTestContext,
} from "./helpers.js";

const LIMIT_RPM = 25;
const TOTAL_BURST_REQUESTS = 200;

http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 429));

const allowedLatency = new Trend("gateway_ratelimit_allowed_ms", true);
const rejectedLatency = new Trend("gateway_ratelimit_rejected_ms", true);
const allowedReqs = new Counter("gateway_ratelimit_allowed_reqs");
const rejectedReqs = new Counter("gateway_ratelimit_rejected_reqs");

export const options = {
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  scenarios: {
    rate_limit_burst: {
      executor: "shared-iterations",
      vus: 30,
      iterations: TOTAL_BURST_REQUESTS,
      maxDuration: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate==0"],
    checks: ["rate==1"],
    gateway_ratelimit_allowed_reqs: [`count==${LIMIT_RPM}`],
    gateway_ratelimit_rejected_reqs: [
      `count==${TOTAL_BURST_REQUESTS - LIMIT_RPM}`,
    ],
    gateway_ratelimit_rejected_ms: ["p(95)<150"],
  },
};

export function setup() {
  const context = createLoadTestContext({
    label: "ratelimit",
    keyCount: 1,
    rateLimitRpm: LIMIT_RPM,
  });

  const msIntoMinute = Date.now() % 60000;
  if (msIntoMinute > 50000) {
    sleep((60500 - msIntoMinute) / 1000);
  }

  return context;
}

export default function (data) {
  const res = http.post(
    `${data.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: data.model,
      messages: [
        { role: "user", content: `Rate limit burst vu=${__VU} iter=${__ITER}` },
      ],
      stream: false,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.apiKeys[0]}`,
      },
    },
  );

  if (res.status === 200) {
    allowedReqs.add(1);
    allowedLatency.add(res.timings.duration);

    check(res, {
      "allowed (200) has X-RateLimit-Limit=25": (r) =>
        getHeader(r, "X-RateLimit-Limit") === String(LIMIT_RPM),
      "allowed (200) has valid X-RateLimit-Remaining (0..24)": (r) => {
        const rem = Number(getHeader(r, "X-RateLimit-Remaining"));
        return Number.isInteger(rem) && rem >= 0 && rem < LIMIT_RPM;
      },
    });
    return;
  }

  rejectedReqs.add(1);
  rejectedLatency.add(res.timings.duration);

  check(res, {
    "rejected status is 429": (r) => r.status === 429,
    "rejected (429) has X-RateLimit-Remaining=0": (r) =>
      getHeader(r, "X-RateLimit-Remaining") === "0",
    "rejected (429) returns RATE_LIMIT_EXCEEDED error envelope": (r) =>
      r.json("error.code") === "RATE_LIMIT_EXCEEDED" &&
      r.json("error.requestId") === getHeader(r, "X-Request-Id"),
  });
}

export function teardown(data) {
  sleep(1.5);

  const summaryRes = http.get(
    `${data.baseUrl}/v1/usage/summary?projectId=${data.projectId}`,
    {
      headers: {
        Cookie: `lgw_session=${data.sessionCookie}; lgw_csrf=${data.csrfToken}`,
      },
    },
  );

  check(summaryRes, {
    "only the 25 allowed requests were logged to request_logs": (r) =>
      r.status === 200 && Number(r.json("data.totalRequests")) === LIMIT_RPM,
  });

  teardownLoadTestContext(data);
}
