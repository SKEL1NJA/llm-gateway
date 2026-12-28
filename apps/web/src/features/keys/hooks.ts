import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  type CreateApiKeyInput,
} from "./api";

export const apiKeysKey = (projectId: string) =>
  ["projects", projectId, "keys"] as const;

export function useApiKeys(projectId: string) {
  return useQuery({
    queryKey: apiKeysKey(projectId),
    queryFn: () => listApiKeys(projectId),
    enabled: projectId.length > 0,
  });
}

export function useCreateApiKey(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateApiKeyInput) => createApiKey(projectId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: apiKeysKey(projectId) });
    },
  });
}

export function useRevokeApiKey(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keyId: string) => revokeApiKey(projectId, keyId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: apiKeysKey(projectId) });
    },
  });
}
