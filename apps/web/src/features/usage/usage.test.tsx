import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "@/App";
import { currentUserKey } from "@/features/auth/hooks";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const projectResponse = {
  data: {
    id: "proj_1",
    ownerId: "user_1",
    name: "production-api",
    createdAt: "2026-12-28T00:00:00.000Z",
  },
};

const keysResponse = {
  data: [
    {
      id: "key_1",
      projectId: "proj_1",
      name: "backend-worker",
      keyPrefix: "lgw_live_abcd123",
      rateLimitRpm: 60,
      monthlyBudgetUsd: null,
      lastUsedAt: "2026-12-28T02:00:00.000Z",
      revokedAt: null,
      createdAt: "2026-12-28T00:00:00.000Z",
    },
  ],
};

function renderUsageScreen() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClient.setQueryData(currentUserKey, {
    id: "user_1",
    email: "dev@example.com",
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/projects/proj_1/usage"]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("usage & logs screen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders summary metrics, filters by range and API key, and paginates logs", async () => {
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = String(input);
      requestedUrls.push(rawUrl);
      const parsed = new URL(rawUrl, "http://localhost:5173");

      if (parsed.pathname === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (parsed.pathname === "/v1/projects/proj_1/keys") {
        return jsonResponse(keysResponse);
      }
      if (parsed.pathname === "/v1/usage/summary") {
        return jsonResponse({
          data: {
            totalRequests: 128,
            totalTokens: 54_200,
            costUsd: "0.004200",
            cacheHitRate: 0.25,
            errorRate: 0.015,
            avgLatencyMs: 285,
          },
        });
      }
      if (parsed.pathname === "/v1/usage/timeseries") {
        return jsonResponse({
          data: [
            {
              bucket: "2026-12-27T00:00:00.000Z",
              requests: 64,
              totalTokens: 27_100,
              costUsd: "0.002100",
              errors: 1,
              cacheHits: 16,
            },
          ],
          meta: { interval: parsed.searchParams.get("interval") ?? "day" },
        });
      }
      if (parsed.pathname === "/v1/usage/logs") {
        const cursor = parsed.searchParams.get("cursor");
        if (cursor === "log_1") {
          return jsonResponse({
            data: [
              {
                id: "log_2",
                requestId: "req_second_page",
                apiKeyId: "key_1",
                requestedModel: "default",
                servedModelSlug: "gemini-3.5-flash-lite",
                statusCode: 502,
                cacheHit: false,
                fallbackUsed: true,
                totalTokens: 24,
                costUsd: "0.000018",
                usageEstimated: true,
                latencyMs: 940,
                createdAt: "2026-12-27T23:00:00.000Z",
              },
            ],
            nextCursor: null,
          });
        }
        return jsonResponse({
          data: [
            {
              id: "log_1",
              requestId: "req_first_page",
              apiKeyId: "key_1",
              requestedModel: "llama-3.3-70b-versatile",
              servedModelSlug: "llama-3.3-70b-versatile",
              statusCode: 200,
              cacheHit: true,
              fallbackUsed: false,
              totalTokens: 420,
              costUsd: "0.000310",
              latencyMs: 18,
              createdAt: "2026-12-28T01:00:00.000Z",
            },
          ],
          nextCursor: "log_1",
        });
      }
      throw new Error(`Unexpected fetch: ${rawUrl}`);
    });

    const user = userEvent.setup();
    renderUsageScreen();

    expect(await screen.findByText("128")).toBeInTheDocument();
    expect(screen.getByText("54,200")).toBeInTheDocument();
    expect(screen.getByText("$0.004200")).toBeInTheDocument();
    expect(screen.getByText("25.0%")).toBeInTheDocument();
    expect(screen.getByText("1.5%")).toBeInTheDocument();
    expect(screen.getByText("285 ms")).toBeInTheDocument();

    expect(await screen.findByText("req_first_page")).toBeInTheDocument();
    expect(screen.getByText("backend-worker")).toBeInTheDocument();
    expect(screen.getByText("HIT")).toBeInTheDocument();

    // Paginate forward and back
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("req_second_page")).toBeInTheDocument();
    expect(screen.getByText("Fallback")).toBeInTheDocument();
    expect(screen.getByText(/gemini-3.5-flash-lite/)).toBeInTheDocument();
    expect(screen.getByText("~24")).toBeInTheDocument();
    expect(screen.getByText("~$0.000018")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByText("req_first_page")).toBeInTheDocument();

    // Switch to 24h range -> hourly interval
    await user.click(screen.getByRole("button", { name: "24h" }));
    expect(await screen.findByText("UTC hourly buckets")).toBeInTheDocument();
    expect(
      requestedUrls.some(
        (u) => u.startsWith("/v1/usage/timeseries") && u.includes("interval=hour"),
      ),
    ).toBe(true);

    // Filter by API key -> passes apiKeyId=key_1 to summary, timeseries, and logs
    await user.selectOptions(screen.getByLabelText("Filter by API key"), "key_1");
    await screen.findByText("req_first_page");
    expect(
      requestedUrls.some(
        (u) => u.startsWith("/v1/usage/logs") && u.includes("apiKeyId=key_1"),
      ),
    ).toBe(true);
  });

  it("renders empty logs state when no requests exist in the window", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const parsed = new URL(String(input), "http://localhost:5173");
      if (parsed.pathname === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (parsed.pathname === "/v1/projects/proj_1/keys") {
        return jsonResponse({ data: [] });
      }
      if (parsed.pathname === "/v1/usage/summary") {
        return jsonResponse({
          data: {
            totalRequests: 0,
            totalTokens: 0,
            costUsd: "0",
            cacheHitRate: 0,
            errorRate: 0,
            avgLatencyMs: 0,
          },
        });
      }
      if (parsed.pathname === "/v1/usage/timeseries") {
        return jsonResponse({ data: [], meta: { interval: "day" } });
      }
      if (parsed.pathname === "/v1/usage/logs") {
        return jsonResponse({ data: [], nextCursor: null });
      }
      throw new Error(`Unexpected fetch: ${String(input)}`);
    });

    renderUsageScreen();

    expect(
      await screen.findByText("No requests logged in this window"),
    ).toBeInTheDocument();
  });

  it("renders error state and retries loading analytics", async () => {
    let summaryAttempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const parsed = new URL(String(input), "http://localhost:5173");
      if (parsed.pathname === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (parsed.pathname === "/v1/projects/proj_1/keys") {
        return jsonResponse({ data: [] });
      }
      if (parsed.pathname === "/v1/usage/summary") {
        summaryAttempts += 1;
        if (summaryAttempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "Analytics query timed out." } },
            500,
          );
        }
        return jsonResponse({
          data: {
            totalRequests: 5,
            totalTokens: 200,
            costUsd: "0.000100",
            cacheHitRate: 0,
            errorRate: 0,
            avgLatencyMs: 120,
          },
        });
      }
      if (parsed.pathname === "/v1/usage/timeseries") {
        return jsonResponse({ data: [], meta: { interval: "day" } });
      }
      if (parsed.pathname === "/v1/usage/logs") {
        return jsonResponse({ data: [], nextCursor: null });
      }
      throw new Error(`Unexpected fetch: ${String(input)}`);
    });

    const user = userEvent.setup();
    renderUsageScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent("Analytics query timed out.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("120 ms")).toBeInTheDocument();
  });
});
