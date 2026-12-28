import { apiRequest } from "@/lib/api";

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  createdAt: string;
}

interface Envelope<T> {
  data: T;
}

export async function listProjects(): Promise<Project[]> {
  const result = await apiRequest<Envelope<Project[]>>("/v1/projects");
  return result.data;
}

export async function getProject(projectId: string): Promise<Project> {
  const result = await apiRequest<Envelope<Project>>(`/v1/projects/${projectId}`);
  return result.data;
}

export async function createProject(name: string): Promise<Project> {
  const result = await apiRequest<Envelope<Project>>("/v1/projects", {
    method: "POST",
    body: { name },
  });
  return result.data;
}

export async function renameProject(projectId: string, name: string): Promise<Project> {
  const result = await apiRequest<Envelope<Project>>(`/v1/projects/${projectId}`, {
    method: "PATCH",
    body: { name },
  });
  return result.data;
}

export async function deleteProject(projectId: string): Promise<void> {
  await apiRequest<void>(`/v1/projects/${projectId}`, {
    method: "DELETE",
  });
}
