import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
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

function renderAuthenticated(initialPath = "/projects") {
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
      <MemoryRouter initialEntries={[initialPath]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("projects screen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.cookie = "lgw_csrf=; Max-Age=0; path=/";
  });

  it("renders empty state and creates a project", async () => {
    document.cookie = "lgw_csrf=csrf_123; path=/";
    let projects: Array<{ id: string; ownerId: string; name: string; createdAt: string }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/v1/projects" && method === "GET") {
        return jsonResponse({ data: projects });
      }
      if (url === "/v1/projects" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as { name: string };
        const created = {
          id: "proj_1",
          ownerId: "user_1",
          name: body.name,
          createdAt: "2026-12-28T00:00:00.000Z",
        };
        projects = [created];
        return jsonResponse({ data: created }, 201);
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const user = userEvent.setup();
    renderAuthenticated();

    expect(await screen.findByText("No projects yet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create project" }));
    const dialog = screen.getByRole("dialog", { name: "Create project" });
    await user.type(within(dialog).getByLabelText("Project name"), "production-api");
    await user.click(within(dialog).getByRole("button", { name: "Create project" }));

    expect(await screen.findByRole("link", { name: "production-api" })).toBeInTheDocument();
    expect(screen.getByText("proj_1")).toBeInTheDocument();
  });

  it("renders error state and retries loading projects", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Database unavailable." } }, 500),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [
            {
              id: "proj_1",
              ownerId: "user_1",
              name: "staging-api",
              createdAt: "2026-12-28T00:00:00.000Z",
            },
          ],
        }),
      );

    const user = userEvent.setup();
    renderAuthenticated();

    expect(await screen.findByRole("alert")).toHaveTextContent("Database unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("link", { name: "staging-api" })).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("renames and archives a project with exact-name confirmation", async () => {
    document.cookie = "lgw_csrf=csrf_123; path=/";
    let projects = [
      {
        id: "proj_1",
        ownerId: "user_1",
        name: "legacy-app",
        createdAt: "2026-12-28T00:00:00.000Z",
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/v1/projects" && method === "GET") {
        return jsonResponse({ data: projects });
      }
      if (url === "/v1/projects/proj_1" && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as { name: string };
        projects = [{ ...projects[0]!, name: body.name }];
        return jsonResponse({ data: projects[0] });
      }
      if (url === "/v1/projects/proj_1" && method === "DELETE") {
        projects = [];
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const user = userEvent.setup();
    renderAuthenticated();

    expect(await screen.findByRole("link", { name: "legacy-app" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rename legacy-app" }));
    const renameDialog = screen.getByRole("dialog", { name: "Rename project" });
    const nameInput = within(renameDialog).getByLabelText("Project name");
    await user.clear(nameInput);
    await user.type(nameInput, "core-gateway");
    await user.click(within(renameDialog).getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("link", { name: "core-gateway" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Archive core-gateway" }));
    const archiveDialog = screen.getByRole("dialog", { name: "Archive project" });
    const archiveButton = within(archiveDialog).getByRole("button", { name: "Archive project" });
    expect(archiveButton).toBeDisabled();

    await user.type(
      within(archiveDialog).getByLabelText('Type "core-gateway" to confirm'),
      "core-gateway",
    );
    expect(archiveButton).toBeEnabled();
    await user.click(archiveButton);

    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
  });

  it("navigates into a project workspace with section tabs", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/v1/projects/proj_1") {
        return jsonResponse({
          data: {
            id: "proj_1",
            ownerId: "user_1",
            name: "production-api",
            createdAt: "2026-12-28T00:00:00.000Z",
          },
        });
      }
      if (url === "/v1/projects/proj_1/keys") {
        return jsonResponse({ data: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticated("/projects/proj_1");

    expect(await screen.findByRole("heading", { name: "production-api" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "API Keys" })).toHaveAttribute(
      "href",
      "/projects/proj_1/keys",
    );
    expect(screen.getByRole("link", { name: "Routing" })).toHaveAttribute(
      "href",
      "/projects/proj_1/routing",
    );
    expect(screen.getByRole("link", { name: "Usage & Logs" })).toHaveAttribute(
      "href",
      "/projects/proj_1/usage",
    );
  });
});
