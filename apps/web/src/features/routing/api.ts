import { apiRequest } from "@/lib/api";

export interface CatalogModel {
  id: string;
  slug: string;
  provider: string;
  inputCostPer1m: string;
  outputCostPer1m: string;
}

export interface RoutingRule {
  id: string;
  projectId: string;
  requestedModel: string;
  targetModelId: string;
  targetModelSlug: string;
  priority: number;
}

export interface RoutingChain {
  requestedModel: string;
  targets: Array<{
    id: string;
    slug: string;
    priority: number;
  }>;
}

interface Envelope<T> {
  data: T;
}

export function groupRoutingChains(rules: RoutingRule[]): RoutingChain[] {
  const grouped = new Map<string, RoutingRule[]>();
  for (const rule of rules) {
    const list = grouped.get(rule.requestedModel) ?? [];
    list.push(rule);
    grouped.set(rule.requestedModel, list);
  }

  return Array.from(grouped.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([requestedModel, items]) => ({
      requestedModel,
      targets: [...items]
        .sort((left, right) => left.priority - right.priority)
        .map((item) => ({
          id: item.id,
          slug: item.targetModelSlug,
          priority: item.priority,
        })),
    }));
}

export async function listCatalogModels(): Promise<CatalogModel[]> {
  const result = await apiRequest<Envelope<CatalogModel[]>>("/v1/catalog/models");
  return result.data;
}

export async function listRoutingRules(projectId: string): Promise<RoutingRule[]> {
  const result = await apiRequest<Envelope<RoutingRule[]>>(
    `/v1/projects/${projectId}/routing`,
  );
  return result.data;
}

export async function saveRoutingChain(
  projectId: string,
  input: { requestedModel: string; targetModels: string[] },
): Promise<RoutingRule[]> {
  const result = await apiRequest<Envelope<RoutingRule[]>>(
    `/v1/projects/${projectId}/routing`,
    {
      method: "PUT",
      body: input,
    },
  );
  return result.data;
}

export async function deleteRoutingChain(
  projectId: string,
  requestedModel: string,
): Promise<void> {
  const params = new URLSearchParams({ requestedModel });
  await apiRequest<void>(
    `/v1/projects/${projectId}/routing?${params.toString()}`,
    { method: "DELETE" },
  );
}
