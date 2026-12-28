import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteRoutingChain,
  listCatalogModels,
  listRoutingRules,
  saveRoutingChain,
} from "./api";

export const catalogModelsKey = ["catalog", "models"] as const;
export const routingRulesKey = (projectId: string) =>
  ["projects", projectId, "routing"] as const;

export function useCatalogModels() {
  return useQuery({
    queryKey: catalogModelsKey,
    queryFn: listCatalogModels,
    staleTime: 5 * 60 * 1000,
  });
}

export function useRoutingRules(projectId: string) {
  return useQuery({
    queryKey: routingRulesKey(projectId),
    queryFn: () => listRoutingRules(projectId),
    enabled: projectId.length > 0,
  });
}

export function useSaveRoutingChain(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { requestedModel: string; targetModels: string[] }) =>
      saveRoutingChain(projectId, input),
    onSuccess: (rules) => {
      queryClient.setQueryData(routingRulesKey(projectId), rules);
    },
  });
}

export function useDeleteRoutingChain(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requestedModel: string) =>
      deleteRoutingChain(projectId, requestedModel),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: routingRulesKey(projectId) });
    },
  });
}
