import http from "k6/http";
import { check } from "k6";
import {
  createLoadTestContext,
  getHeader,
  teardownLoadTestContext,
} from "./helpers.js";

export const options = {
  vus: 1,
  iterations: 5,
  thresholds: {
    http_req_failed: ["rate==0"],
    http_req_duration: ["p(95)<250"],
    checks: ["rate==1"],
  },
};

export function setup() {
  return createLoadTestContext({
    label: "smoke",
    keyCount: 1,
    rateLimitRpm: 600,
  });
}

export default function (data) {
  const apiKey = data.apiKeys[0];

  const response = http.post(
    `${data.baseUrl}/v1/chat/completions`,
    JSON.stringify({
      model: data.model,
      messages: [
        { role: "user", content: `Smoke check iteration ${__ITER}` },
      ],
      stream: false,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
    },
  );

  check(response, {
    "status is 200": (r) => r.status === 200,
    "served by mock/load-test": (r) =>
      getHeader(r, "X-Served-Model") === data.model,
    "cache header is MISS on unique prompt": (r) =>
      getHeader(r, "X-Cache") === "MISS",
    "body contains mock completion": (r) =>
      String(r.json("choices.0.message.content")).includes("Mock completion"),
  });
}

export function teardown(data) {
  teardownLoadTestContext(data);
}
