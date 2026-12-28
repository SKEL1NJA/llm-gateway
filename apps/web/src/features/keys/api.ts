import { apiRequest } from "@/lib/api";

export interface ApiKeyItem {
  id: string;
  projectId: string;
  name: string;
  keyPrefix: string;
  rateLimitRpm: number;
  monthlyBudgetUsd: string | null;
  lastUsedAt?: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiKey extends ApiKeyItem {
  key: string;
}

export interface CreateApiKeyInput {
  name: string;
  rateLimitRpm?: number;
  monthlyBudgetUsd?: string | null;
}

interface Envelope<T> {
  data: T;
}

export async function listApiKeys(projectId: string): Promise<ApiKeyItem[]> {
  const result = await apiRequest<Envelope<ApiKeyItem[]>>(
    `/v1/projects/${projectId}/keys`,
  );
  return result.data;
}

export async function createApiKey(
  projectId: string,
  input: CreateApiKeyInput,
): Promise<CreatedApiKey> {
  const result = await apiRequest<Envelope<CreatedApiKey>>(
    `/v1/projects/${projectId}/keys`,
    {
      method: "POST",
      body: input,
    },
  );
  return result.data;
}

export async function revokeApiKey(projectId: string, keyId: string): Promise<void> {
  await apiRequest<void>(`/v1/projects/${projectId}/keys/${keyId}`, {
    method: "DELETE",
  });
}
