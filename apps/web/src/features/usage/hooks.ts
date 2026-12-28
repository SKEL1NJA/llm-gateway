import { useQuery } from "@tanstack/react-query";
import {
  fetchUsageLogs,
  fetchUsageSummary,
  fetchUsageTimeseries,
  type UsageInterval,
  type UsageWindowFilter,
} from "./api";

export function useUsageSummary(filter: UsageWindowFilter) {
  return useQuery({
    queryKey: [
      "projects",
      filter.projectId,
      "usage",
      "summary",
      filter.from,
      filter.to,
      filter.apiKeyId ?? "all",
    ],
    queryFn: () => fetchUsageSummary(filter),
    enabled: filter.projectId.length > 0,
  });
}

export function useUsageTimeseries(
  filter: UsageWindowFilter & { interval: UsageInterval },
) {
  return useQuery({
    queryKey: [
      "projects",
      filter.projectId,
      "usage",
      "timeseries",
      filter.interval,
      filter.from,
      filter.to,
      filter.apiKeyId ?? "all",
    ],
    queryFn: () => fetchUsageTimeseries(filter),
    enabled: filter.projectId.length > 0,
  });
}

export function useUsageLogs(
  filter: UsageWindowFilter & { limit?: number; cursor?: string },
) {
  return useQuery({
    queryKey: [
      "projects",
      filter.projectId,
      "usage",
      "logs",
      filter.from,
      filter.to,
      filter.apiKeyId ?? "all",
      filter.limit ?? 25,
      filter.cursor ?? "first",
    ],
    queryFn: () => fetchUsageLogs(filter),
    enabled: filter.projectId.length > 0,
  });
}
