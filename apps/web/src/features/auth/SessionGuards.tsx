import type { ReactNode } from "react";
import { Link, Navigate, Outlet } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { useCurrentUser, useLogout } from "./hooks";

function SessionLoadingScreen() {
  return (
    <div
      role="status"
      aria-label="Checking session"
      className="flex min-h-screen items-center justify-center"
    >
      <div className="flex items-center gap-2.5 text-sm text-neutral-600">
        <span
          aria-hidden="true"
          className="size-4 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-800"
        />
        <span>Loading workspace...</span>
      </div>
    </div>
  );
}

function SessionErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <Alert>Could not verify your session with the gateway API.</Alert>
      <div>
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

export function RequireAuth({ children }: { children?: ReactNode }) {
  const { data: user, isPending, isError, refetch } = useCurrentUser();

  if (isPending) {
    return <SessionLoadingScreen />;
  }

  if (isError) {
    return <SessionErrorScreen onRetry={() => void refetch()} />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return children ? <>{children}</> : <Outlet />;
}

export function GuestOnly() {
  const { data: user, isPending } = useCurrentUser();

  if (isPending) {
    return <SessionLoadingScreen />;
  }

  if (user) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}

export function DashboardShell() {
  const { data: user } = useCurrentUser();
  const logoutMutation = useLogout();

  if (!user) {
    return null;
  }

  return (
    <div className="min-h-screen bg-neutral-50">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-6">
            <Link to="/projects" className="flex items-center gap-2.5">
              <span aria-hidden="true" className="size-4 rounded bg-accent" />
              <span className="text-sm font-semibold tracking-tight text-neutral-900">
                LLM Gateway
              </span>
            </Link>
            <nav aria-label="Workspace" className="flex items-center gap-4 text-sm">
              <Link
                to="/projects"
                className="font-medium text-neutral-700 hover:text-neutral-900"
              >
                Projects
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-neutral-600">{user.email}</span>
            <Button
              variant="secondary"
              size="sm"
              loading={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate()}
            >
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
