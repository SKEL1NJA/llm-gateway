import { Link, NavLink, Outlet, useParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ApiError } from "@/lib/api";
import { useProject } from "./hooks";

const tabs = [
  { to: "keys", label: "API Keys" },
  { to: "routing", label: "Routing" },
  { to: "usage", label: "Usage & Logs" },
] as const;

export function ProjectLayout() {
  const { projectId = "" } = useParams();
  const { data: project, isPending, isError, error, refetch } = useProject(projectId);

  if (isPending) {
    return (
      <div role="status" aria-label="Loading project" className="space-y-4">
        <div className="h-5 w-48 animate-pulse rounded bg-neutral-200" />
        <div className="h-9 w-80 animate-pulse rounded bg-neutral-100" />
      </div>
    );
  }

  if (isError || !project) {
    const isNotFound = error instanceof ApiError && error.status === 404;
    const message =
      error instanceof ApiError ? error.message : "Could not load this project.";

    return (
      <div className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
        <Alert>{message}</Alert>
        <div className="flex items-center gap-2">
          <Link
            to="/projects"
            className="inline-flex h-9 items-center justify-center rounded-md border border-neutral-300 bg-white px-3.5 text-sm font-medium text-neutral-900 hover:bg-neutral-50"
          >
            Back to projects
          </Link>
          {!isNotFound && (
            <Button variant="secondary" onClick={() => void refetch()}>
              Retry
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs text-neutral-500">
          <Link to="/projects" className="hover:text-neutral-900">
            Projects
          </Link>
          <span aria-hidden="true">/</span>
          <span className="font-mono text-neutral-700">{project.id}</span>
        </div>
        <h1 className="text-lg font-semibold tracking-tight text-neutral-900">{project.name}</h1>
      </div>

      <nav
        aria-label="Project sections"
        className="flex gap-6 border-b border-neutral-200 text-sm"
      >
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={`/projects/${project.id}/${tab.to}`}
            className={({ isActive }) =>
              `-mb-px border-b-2 pb-2.5 font-medium transition-colors ${
                isActive
                  ? "border-accent text-neutral-900"
                  : "border-transparent text-neutral-500 hover:text-neutral-800"
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>

      <Outlet context={{ project }} />
    </div>
  );
}

export function ProjectSectionPlaceholder({ title }: { title: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-6">
      <h2 className="text-sm font-semibold text-neutral-900">{title}</h2>
      <p className="mt-1 text-sm text-neutral-600">
        This section will be built in an upcoming screen.
      </p>
    </div>
  );
}
