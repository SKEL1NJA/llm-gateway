import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "@/App";
import { currentUserKey } from "@/features/auth/hooks";
import type { ApiKeyItem } from "./api";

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

function renderKeysScreen() {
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
      <MemoryRouter initialEntries={["/projects/proj_1/keys"]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("API keys screen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.cookie = "lgw_csrf=; Max-Age=0; path=/";
  });

  it("creates a key, displays the raw secret once, and lists only the prefix afterwards", async () => {
    document.cookie = "lgw_csrf=csrf_123; path=/";
    let keys: ApiKeyItem[] = [];
    const rawSecret = "lgw_live_secret_once_token_1234567890";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/v1/projects/proj_1" && method === "GET") {
        return jsonResponse(projectResponse);
      }
      if (url === "/v1/projects/proj_1/keys" && method === "GET") {
        return jsonResponse({ data: keys });
      }
      if (url === "/v1/projects/proj_1/keys" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as {
          name: string;
          rateLimitRpm: number;
          monthlyBudgetUsd: string | null;
        };
        const record: ApiKeyItem = {
          id: "key_1",
          projectId: "proj_1",
          name: body.name,
          keyPrefix: "lgw_live_secret_",
          rateLimitRpm: body.rateLimitRpm,
          monthlyBudgetUsd: body.monthlyBudgetUsd,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: "2026-12-28T00:00:00.000Z",
        };
        keys = [record];
        return jsonResponse({ data: { ...record, key: rawSecret } }, 201);
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const user = userEvent.setup();
    renderKeysScreen();

    expect(await screen.findByText("No API keys yet")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Create key" })[0]!);
    const createDialog = screen.getByRole("dialog", { name: "Create API key" });
    expect(
      within(createDialog).getByText(/Enforced per UTC calendar month/i),
    ).toBeInTheDocument();

    await user.type(within(createDialog).getByLabelText("Name"), "worker-service");
    const rpmInput = within(createDialog).getByLabelText("Rate limit (requests per minute)");
    await user.clear(rpmInput);
    await user.type(rpmInput, "120");
    await user.type(
      within(createDialog).getByLabelText("Monthly budget in USD (optional)"),
      "25.50",
    );
    await user.click(within(createDialog).getByRole("button", { name: "Create key" }));

    const secretDialog = await screen.findByRole("dialog", { name: "Save your secret key" });
    expect(within(secretDialog).getByDisplayValue(rawSecret)).toBeInTheDocument();

    await user.click(within(secretDialog).getByRole("button", { name: "Done" }));

    expect(screen.queryByDisplayValue(rawSecret)).not.toBeInTheDocument();
    expect(await screen.findByText("worker-service")).toBeInTheDocument();
    expect(screen.getByText("lgw_live_secret_...")).toBeInTheDocument();
    expect(screen.getByText("120 RPM")).toBeInTheDocument();
    expect(screen.getByText("$25.50")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();

    const table = screen.getByRole("table");
    expect(table.parentElement).toHaveClass("overflow-x-auto");
  });

  it("validates key inputs before submitting", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (url === "/v1/projects/proj_1/keys") {
        return jsonResponse({ data: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const user = userEvent.setup();
    renderKeysScreen();

    await screen.findByText("No API keys yet");
    await user.click(screen.getAllByRole("button", { name: "Create key" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "Create API key" });

    const rpmInput = within(dialog).getByLabelText("Rate limit (requests per minute)");
    await user.clear(rpmInput);
    await user.type(rpmInput, "0");
    await user.type(
      within(dialog).getByLabelText("Monthly budget in USD (optional)"),
      "abc",
    );
    await user.click(within(dialog).getByRole("button", { name: "Create key" }));

    expect(within(dialog).getByText("Key name is required.")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Enter an integer between 1 and 10,000 RPM."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Enter a valid USD amount (for example 25 or 25.00)."),
    ).toBeInTheDocument();
  });

  it("revokes an active key after confirmation", async () => {
    document.cookie = "lgw_csrf=csrf_123; path=/";
    let keys: ApiKeyItem[] = [
      {
        id: "key_1",
        projectId: "proj_1",
        name: "staging-cli",
        keyPrefix: "lgw_live_abcd123",
        rateLimitRpm: 60,
        monthlyBudgetUsd: null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: "2026-12-28T00:00:00.000Z",
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (url === "/v1/projects/proj_1/keys" && method === "GET") {
        return jsonResponse({ data: keys });
      }
      if (url === "/v1/projects/proj_1/keys/key_1" && method === "DELETE") {
        keys = [{ ...keys[0]!, revokedAt: "2026-12-28T01:00:00.000Z" }];
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const user = userEvent.setup();
    renderKeysScreen();

    expect(await screen.findByText("staging-cli")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Revoke staging-cli" }));

    const dialog = screen.getByRole("dialog", { name: "Revoke API key" });
    await user.click(within(dialog).getByRole("button", { name: "Revoke key" }));

    expect(await screen.findByText("Revoked")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke staging-cli" })).not.toBeInTheDocument();
  });

  it("renders error state and retries loading keys", async () => {
    let attempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (url === "/v1/projects/proj_1/keys") {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "Key store unavailable." } },
            500,
          );
        }
        return jsonResponse({ data: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const user = userEvent.setup();
    renderKeysScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent("Key store unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No API keys yet")).toBeInTheDocument();
  });
});
