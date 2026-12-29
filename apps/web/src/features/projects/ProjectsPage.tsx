import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ApiError } from "@/lib/api";
import type { Project } from "./api";
import {
  useCreateProject,
  useDeleteProject,
  useProjects,
  useRenameProject,
} from "./hooks";

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

export function ProjectsPage() {
  const { data: projects, isPending, isError, error, refetch } = useProjects();
  const createMutation = useCreateProject();
  const renameMutation = useRenameProject();
  const deleteMutation = useDeleteProject();

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newNameError, setNewNameError] = useState<string | undefined>();

  const [renaming, setRenaming] = useState<Project | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | undefined>();

  const [deleting, setDeleting] = useState<Project | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");

  function openCreate() {
    createMutation.reset();
    setNewName("");
    setNewNameError(undefined);
    setCreateOpen(true);
  }

  function openRename(project: Project) {
    renameMutation.reset();
    setRenaming(project);
    setRenameValue(project.name);
    setRenameError(undefined);
  }

  function openDelete(project: Project) {
    deleteMutation.reset();
    setDeleting(project);
    setDeleteConfirm("");
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setNewNameError("Project name is required.");
      return;
    }
    if (trimmed.length > 120) {
      setNewNameError("Project name must be 120 characters or fewer.");
      return;
    }
    setNewNameError(undefined);

    try {
      await createMutation.mutateAsync(trimmed);
      setCreateOpen(false);
    } catch {
      // Mutation error rendered in modal.
    }
  }

  async function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renaming) {
      return;
    }
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenameError("Project name is required.");
      return;
    }
    if (trimmed.length > 120) {
      setRenameError("Project name must be 120 characters or fewer.");
      return;
    }
    setRenameError(undefined);

    try {
      await renameMutation.mutateAsync({ projectId: renaming.id, name: trimmed });
      setRenaming(null);
    } catch {
      // Mutation error rendered in modal.
    }
  }

  async function handleDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deleting || deleteConfirm !== deleting.name) {
      return;
    }
    try {
      await deleteMutation.mutateAsync(deleting.id);
      setDeleting(null);
    } catch {
      // Mutation error rendered in modal.
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-neutral-900">Projects</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Isolate API keys, fallback rules, and usage logs by environment or application.
          </p>
        </div>
        <Button onClick={openCreate}>New project</Button>
      </div>

      {isPending && (
        <div
          role="status"
          aria-label="Loading projects"
          className="overflow-hidden rounded-lg border border-neutral-200 bg-white"
        >
          <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-3">
            <div className="h-3.5 w-32 animate-pulse rounded bg-neutral-200" />
          </div>
          <div className="divide-y divide-neutral-200">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center justify-between px-4 py-3.5">
                <div className="space-y-2">
                  <div className="h-3.5 w-40 animate-pulse rounded bg-neutral-200" />
                  <div className="h-3 w-56 animate-pulse rounded bg-neutral-100" />
                </div>
                <div className="h-7 w-28 animate-pulse rounded bg-neutral-100" />
              </div>
            ))}
          </div>
        </div>
      )}

      {isError && (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <Alert>{errorMessage(error, "Could not load projects.")}</Alert>
          <div className="mt-4">
            <Button variant="secondary" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        </div>
      )}

      {!isPending && !isError && projects && projects.length === 0 && (
        <div className="rounded-lg border border-neutral-200 bg-white px-6 py-12 text-center">
          <h2 className="text-sm font-semibold text-neutral-900">No projects yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-neutral-600">
            Create your first project to issue gateway API keys, configure model fallback chains,
            and track token spend.
          </p>
          <div className="mt-5">
            <Button onClick={openCreate}>Create project</Button>
          </div>
        </div>
      )}

      {!isPending && !isError && projects && projects.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full divide-y divide-neutral-200 text-left text-sm">
            <thead className="bg-neutral-50 text-xs font-medium text-neutral-500">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Project ID
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Created
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {projects.map((project) => (
                <tr key={project.id} className="hover:bg-neutral-50/70">
                  <td className="px-4 py-3 font-medium text-neutral-900">
                    <Link
                      to={`/projects/${project.id}/keys`}
                      className="hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {project.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-neutral-600">{project.id}</td>
                  <td className="px-4 py-3 text-neutral-600">{formatDate(project.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <Link
                        to={`/projects/${project.id}/keys`}
                        className="inline-flex h-8 items-center justify-center rounded-md border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-900 transition-colors hover:bg-neutral-50"
                      >
                        Open
                      </Link>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Rename ${project.name}`}
                        onClick={() => openRename(project)}
                      >
                        Rename
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Archive ${project.name}`}
                        className="text-red-700 hover:bg-red-50 hover:text-red-800"
                        onClick={() => openDelete(project)}
                      >
                        Archive
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={createOpen}
        title="Create project"
        description="Use separate projects for production, staging, or distinct services."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreate} noValidate className="space-y-4">
          {createMutation.isError && (
            <Alert>{errorMessage(createMutation.error, "Could not create project.")}</Alert>
          )}
          <Field
            label="Project name"
            name="name"
            autoFocus
            placeholder="production-api"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            error={newNameError}
          />
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateOpen(false)}
              disabled={createMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              Create project
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={renaming !== null}
        title="Rename project"
        description="Changing the name will not affect existing API keys or routing rules."
        onClose={() => setRenaming(null)}
      >
        <form onSubmit={handleRename} noValidate className="space-y-4">
          {renameMutation.isError && (
            <Alert>{errorMessage(renameMutation.error, "Could not rename project.")}</Alert>
          )}
          <Field
            label="Project name"
            name="name"
            autoFocus
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            error={renameError}
          />
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRenaming(null)}
              disabled={renameMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" loading={renameMutation.isPending}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={deleting !== null}
        title="Archive project"
        description="This archives the project, immediately revokes its active API keys, and hides it from the dashboard while preserving its request history for audit and billing."
        onClose={() => setDeleting(null)}
      >
        {deleting && (
          <form onSubmit={handleDelete} noValidate className="space-y-4">
            {deleteMutation.isError && (
              <Alert>{errorMessage(deleteMutation.error, "Could not archive project.")}</Alert>
            )}
            <Field
              label={`Type "${deleting.name}" to confirm`}
              name="confirmName"
              autoFocus
              value={deleteConfirm}
              onChange={(event) => setDeleteConfirm(event.target.value)}
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDeleting(null)}
                disabled={deleteMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                loading={deleteMutation.isPending}
                disabled={deleteConfirm !== deleting.name}
              >
                Archive project
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
