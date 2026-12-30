import http from "k6/http";
import { check, fail } from "k6";

export const BASE_URL = __ENV.BASE_URL || "http://127.0.0.1:3000";
export const MOCK_MODEL = "mock/load-test";

export function getHeader(response, name) {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(response.headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

function extractCookie(response, name) {
  const entries = response.cookies[name];
  if (!entries || entries.length === 0 || !entries[0].value) {
    fail(`Expected cookie "${name}" on ${response.url} (HTTP ${response.status})`);
  }
  return entries[0].value;
}

export function createLoadTestContext({
  label = "k6",
  keyCount = 1,
  rateLimitRpm = 10000,
} = {}) {
  const readyRes = http.get(`${BASE_URL}/health/ready`);
  if (readyRes.status !== 200) {
    fail(
      `Gateway is not ready at ${BASE_URL}/health/ready (HTTP ${readyRes.status}). Make sure Docker and "npm run loadtest:server" are running.`,
    );
  }

  const runId = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const email = `k6-${label}-${runId}@loadtest.local`;
  const password = `LoadTest_${runId}_Pw!`;

  const registerRes = http.post(
    `${BASE_URL}/v1/auth/register`,
    JSON.stringify({ email, password }),
    { headers: { "Content-Type": "application/json" } },
  );

  if (registerRes.status !== 201) {
    fail(
      `Failed to register temporary load-test user (HTTP ${registerRes.status}): ${registerRes.body}`,
    );
  }

  const sessionCookie = extractCookie(registerRes, "lgw_session");
  const csrfToken = extractCookie(registerRes, "lgw_csrf");
  http.cookieJar().clear(BASE_URL);

  const managementHeaders = {
    "Content-Type": "application/json",
    Cookie: `lgw_session=${sessionCookie}; lgw_csrf=${csrfToken}`,
    "X-CSRF-Token": csrfToken,
  };

  const projectRes = http.post(
    `${BASE_URL}/v1/projects`,
    JSON.stringify({ name: `loadtest-${label}-${runId}` }),
    { headers: managementHeaders },
  );

  if (projectRes.status !== 201) {
    fail(
      `Failed to create temporary project (HTTP ${projectRes.status}): ${projectRes.body}`,
    );
  }

  const projectId = projectRes.json("data.id");
  const apiKeys = [];

  for (let i = 0; i < keyCount; i += 1) {
    const keyRes = http.post(
      `${BASE_URL}/v1/projects/${projectId}/keys`,
      JSON.stringify({
        name: `${label}-key-${i + 1}`,
        rateLimitRpm,
      }),
      { headers: managementHeaders },
    );

    if (keyRes.status !== 201) {
      fail(
        `Failed to create temporary API key (HTTP ${keyRes.status}): ${keyRes.body}`,
      );
    }

    apiKeys.push(keyRes.json("data.key"));
  }

  const modelsRes = http.get(`${BASE_URL}/v1/models`, {
    headers: { Authorization: `Bearer ${apiKeys[0]}` },
  });

  const models = modelsRes.status === 200 ? modelsRes.json("data") : [];
  const hasMockModel =
    Array.isArray(models) && models.some((m) => m.id === MOCK_MODEL);

  if (!hasMockModel) {
    fail(
      `Model "${MOCK_MODEL}" is not enabled. Run "npm run loadtest:prepare" before starting k6.`,
    );
  }

  return {
    baseUrl: BASE_URL,
    model: MOCK_MODEL,
    projectId,
    apiKeys,
    sessionCookie,
    csrfToken,
  };
}

export function teardownLoadTestContext(context) {
  if (!context || !context.projectId) {
    return;
  }

  const managementHeaders = {
    Cookie: `lgw_session=${context.sessionCookie}; lgw_csrf=${context.csrfToken}`,
    "X-CSRF-Token": context.csrfToken,
  };

  const archiveRes = http.del(
    `${context.baseUrl}/v1/projects/${context.projectId}`,
    null,
    { headers: managementHeaders },
  );

  check(archiveRes, {
    "archived temporary load-test project (204)": (r) => r.status === 204,
  });

  http.post(`${context.baseUrl}/v1/auth/logout`, null, {
    headers: managementHeaders,
  });
}
