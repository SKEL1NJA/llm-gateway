import { apiRequest } from "@/lib/api";

export type UsageInterval = "hour" | "day";

export interface UsageSummary {
  totalRequests: number;
  totalTokens: number;
  costUsd: string;
  cacheHitRate: number;
  errorRate: number;
  avgLatencyMs: number;
}

export interface UsageTimeseriesPoint {
  bucket: string;
  requests: number;
  totalTokens: number;
  costUsd: string;
  errors: number;
  cacheHits: number;
}

export interface UsageLogEntry {
  id: string;
  requestId: string;
  apiKeyId: string;
  requestedModel: string;
  servedModelSlug?: string | null;
  statusCode: number;
  isStream?: boolean;
  cacheHit: boolean;
  fallbackUsed: boolean;
  totalTokens: number;
  costUsd: string;
  usageEstimated?: boolean;
  latencyMs: number;
  errorCode?: string | null;
  createdAt: string;
}

export interface UsageLogsPage {
  data: UsageLogEntry[];
  nextCursor: string | null;
}

export interface UsageWindowFilter {
  projectId: string;
  from: string;
  to: string;
  apiKeyId?: string;
}

interface Envelope<T> {
  data: T;
}

function buildFilterParams(filter: UsageWindowFilter): URLSearchParams {
  const params = new URLSearchParams({
    projectId: filter.projectId,
    from: filter.from,
    to: filter.to,
  });
  if (filter.apiKeyId) {
    params.set("apiKeyId", filter.apiKeyId);
  }
  return params;
}

export async function fetchUsageSummary(filter: UsageWindowFilter): Promise<UsageSummary> {
  const params = buildFilterParams(filter);
  const result = await apiRequest<Envelope<UsageSummary>>(
    `/v1/usage/summary?${params.toString()}`,
  );
  return result.data;
}

export async function fetchUsageTimeseries(
  filter: UsageWindowFilter & { interval: UsageInterval },
): Promise<UsageTimeseriesPoint[]> {
  const params = buildFilterParams(filter);
  params.set("interval", filter.interval);
  const result = await apiRequest<Envelope<UsageTimeseriesPoint[]>>(
    `/v1/usage/timeseries?${params.toString()}`,
  );
  return result.data;
}

export async function fetchUsageLogs(
  filter: UsageWindowFilter & { limit?: number; cursor?: string },
): Promise<UsageLogsPage> {
  const params = buildFilterParams(filter);
  params.set("limit", String(filter.limit ?? 25));
  if (filter.cursor) {
    params.set("cursor", filter.cursor);
  }
  return apiRequest<UsageLogsPage>(`/v1/usage/logs?${params.toString()}`);
}
