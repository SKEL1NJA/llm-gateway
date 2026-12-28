import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "@/App";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderAt(initialPath: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("auth screens", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.cookie = "lgw_csrf=; Max-Age=0; path=/";
  });

  it("redirects unauthenticated visitors from / to /login", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401),
    );

    renderAt("/");

    expect(screen.getByRole("status", { name: /checking session/i })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("validates login fields before calling the API", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401),
    );
    const user = userEvent.setup();

    renderAt("/login");
    await screen.findByRole("heading", { name: "Sign in" });

    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.getByText("Email is required.")).toBeInTheDocument();
    expect(screen.getByText("Password is required.")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("shows API error messages on failed login", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401),
      )
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "UNAUTHORIZED", message: "Invalid email or password." } }, 401),
      );
    const user = userEvent.setup();

    renderAt("/login");
    await screen.findByRole("heading", { name: "Sign in" });

    await user.type(screen.getByLabelText("Email"), "dev@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password.");
  });

  it("signs in, lands on the dashboard, and sends X-CSRF-Token on sign out", async () => {
    document.cookie = "lgw_csrf=csrf_token_123; path=/";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401),
      )
      .mockResolvedValueOnce(
        jsonResponse({ data: { id: "user_1", email: "dev@example.com" } }, 200),
      )
      .mockResolvedValueOnce(jsonResponse({ data: [] }, 200))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const user = userEvent.setup();

    renderAt("/login");
    await screen.findByRole("heading", { name: "Sign in" });

    await user.type(screen.getByLabelText("Email"), "dev@example.com");
    await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("button", { name: "Sign out" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    });

    const logoutCall = fetchSpy.mock.calls.find((call) => call[0] === "/v1/auth/logout");
    expect(logoutCall).toBeDefined();
    expect((logoutCall?.[1] as RequestInit)?.headers).toMatchObject({
      "X-CSRF-Token": "csrf_token_123",
    });
  });

  it("registers a new account and checks password confirmation", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401),
      )
      .mockResolvedValueOnce(
        jsonResponse({ data: { id: "user_2", email: "new@example.com" } }, 201),
      )
      .mockResolvedValueOnce(jsonResponse({ data: [] }, 200));
    const user = userEvent.setup();

    renderAt("/register");
    await screen.findByRole("heading", { name: "Create account" });

    await user.type(screen.getByLabelText("Email"), "new@example.com");
    await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await user.type(screen.getByLabelText("Confirm password"), "mismatch");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(screen.getByText("Passwords do not match.")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Confirm password"));
    await user.type(screen.getByLabelText("Confirm password"), "correct-horse-battery");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
});
