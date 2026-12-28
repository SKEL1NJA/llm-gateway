import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "@/App";
import { currentUserKey } from "@/features/auth/hooks";
import type { CatalogModel, RoutingRule } from "./api";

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

const sampleCatalog: CatalogModel[] = [
  {
    id: "m_1",
    slug: "llama-3.3-70b-versatile",
    provider: "groq",
    inputCostPer1m: "0.590000",
    outputCostPer1m: "0.790000",
  },
  {
    id: "m_2",
    slug: "gemini-3.5-flash-lite",
    provider: "gemini",
    inputCostPer1m: "0.000000",
    outputCostPer1m: "0.000000",
  },
  {
    id: "m_3",
    slug: "nvidia/nemotron-3.5-super-vl:free",
    provider: "openrouter",
    inputCostPer1m: "0.000000",
    outputCostPer1m: "0.000000",
  },
];

function renderRoutingScreen() {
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
      <MemoryRouter initialEntries={["/projects/proj_1/routing"]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("routing screen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.cookie = "lgw_csrf=; Max-Age=0; path=/";
  });

  it("creates, reorders, and deletes an ordered fallback chain", async () => {
    document.cookie = "lgw_csrf=csrf_123; path=/";
    let rules: RoutingRule[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (url === "/v1/catalog/models") {
        return jsonResponse({ data: sampleCatalog });
      }
      if (url === "/v1/projects/proj_1/routing" && method === "GET") {
        return jsonResponse({ data: rules });
      }
      if (url === "/v1/projects/proj_1/routing" && method === "PUT") {
        const body = JSON.parse(String(init?.body)) as {
          requestedModel: string;
          targetModels: string[];
        };
        rules = body.targetModels.map((slug, index) => ({
          id: `rule_${index + 1}`,
          projectId: "proj_1",
          requestedModel: body.requestedModel,
          targetModelId: `model_${index + 1}`,
          targetModelSlug: slug,
          priority: index + 1,
        }));
        return jsonResponse({ data: rules });
      }
      if (
        url === "/v1/projects/proj_1/routing?requestedModel=default" &&
        method === "DELETE"
      ) {
        rules = [];
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const user = userEvent.setup();
    renderRoutingScreen();

    expect(await screen.findByText("No fallback rules configured")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Add rule" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "Add fallback rule" });

    await user.type(within(dialog).getByLabelText("Requested model or alias"), "default");
    await user.click(within(dialog).getByRole("button", { name: "Add fallback step" }));

    // Reorder step 2 to become step 1
    await user.click(within(dialog).getByRole("button", { name: "Move step 2 up" }));

    expect(within(dialog).getByLabelText("Step 1 target model")).toHaveValue(
      "gemini-3.5-flash-lite",
    );
    expect(within(dialog).getByLabelText("Step 2 target model")).toHaveValue(
      "llama-3.3-70b-versatile",
    );

    await user.click(within(dialog).getByRole("button", { name: "Save rule" }));

    expect(await screen.findByRole("cell", { name: "default" })).toBeInTheDocument();
    expect(screen.getByText("gemini-3.5-flash-lite")).toBeInTheDocument();
    expect(screen.getByText("llama-3.3-70b-versatile")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete default" }));
    const deleteDialog = screen.getByRole("dialog", { name: "Delete fallback rule" });
    await user.click(within(deleteDialog).getByRole("button", { name: "Delete rule" }));

    expect(await screen.findByText("No fallback rules configured")).toBeInTheDocument();
  });

  it("prevents duplicate target models in the same chain", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (url === "/v1/catalog/models") {
        return jsonResponse({ data: sampleCatalog });
      }
      if (url === "/v1/projects/proj_1/routing") {
        return jsonResponse({ data: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const user = userEvent.setup();
    renderRoutingScreen();

    await screen.findByText("No fallback rules configured");
    await user.click(screen.getAllByRole("button", { name: "Add rule" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "Add fallback rule" });

    await user.type(within(dialog).getByLabelText("Requested model or alias"), "fast");
    await user.click(within(dialog).getByRole("button", { name: "Add fallback step" }));
    await user.selectOptions(
      within(dialog).getByLabelText("Step 2 target model"),
      "llama-3.3-70b-versatile",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save rule" }));

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Each target model in a fallback chain must be unique.",
    );
  });

  it("renders error state and retries loading routing data", async () => {
    let attempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/v1/projects/proj_1") {
        return jsonResponse(projectResponse);
      }
      if (url === "/v1/catalog/models") {
        return jsonResponse({ data: sampleCatalog });
      }
      if (url === "/v1/projects/proj_1/routing") {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "Routing table unavailable." } },
            500,
          );
        }
        return jsonResponse({ data: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const user = userEvent.setup();
    renderRoutingScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent("Routing table unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No fallback rules configured")).toBeInTheDocument();
  });
});
