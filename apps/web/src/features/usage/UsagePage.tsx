import { useMemo, useState } from "react";
import { useParams } from "react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useApiKeys } from "@/features/keys/hooks";
import { ApiError } from "@/lib/api";
import type { UsageInterval } from "./api";
import { useUsageLogs, useUsageSummary, useUsageTimeseries } from "./hooks";

type RangePreset = "24h" | "7d" | "30d";
type ChartMetric = "requests" | "totalTokens" | "costNumber";

const RANGE_OPTIONS: Array<{
  id: RangePreset;
  label: string;
  durationMs: number;
  interval: UsageInterval;
}> = [
  { id: "24h", label: "24h", durationMs: 24 * 60 * 60 * 1000, interval: "hour" },
  { id: "7d", label: "7d", durationMs: 7 * 24 * 60 * 60 * 1000, interval: "day" },
  { id: "30d", label: "30d", durationMs: 30 * 24 * 60 * 60 * 1000, interval: "day" },
];

const METRIC_OPTIONS: Array<{ id: ChartMetric; label: string }> = [
  { id: "requests", label: "Requests" },
  { id: "totalTokens", label: "Tokens" },
  { id: "costNumber", label: "Cost (USD)" },
];

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

function formatCost(usd: string): string {
  const num = Number(usd);
  if (!Number.isFinite(num)) {
    return `$${usd}`;
  }
  if (num === 0) {
    return "$0.00";
  }
  if (num < 0.01) {
    return `$${num.toFixed(6)}`;
  }
  return `$${num.toFixed(4)}`;
}

function formatPercent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function formatBucketLabel(iso: string, interval: UsageInterval): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  if (interval === "hour") {
    return new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    }).format(date);
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

export function UsagePage() {
  const { projectId = "" } = useParams();
  const [rangePreset, setRangePreset] = useState<RangePreset>("7d");
  const [selectedKeyId, setSelectedKeyId] = useState<string>("");
  const [anchorMs, setAnchorMs] = useState<number>(() => Date.now());
  const [chartMetric, setChartMetric] = useState<ChartMetric>("requests");
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([undefined]);

  const activeRange =
    RANGE_OPTIONS.find((option) => option.id === rangePreset) ?? RANGE_OPTIONS[1]!;
  const currentCursor = cursorStack[cursorStack.length - 1];

  const windowFilter = useMemo(() => {
    const to = new Date(anchorMs).toISOString();
    const from = new Date(anchorMs - activeRange.durationMs).toISOString();
    return {
      projectId,
      from,
      to,
      apiKeyId: selectedKeyId || undefined,
    };
  }, [projectId, anchorMs, activeRange.durationMs, selectedKeyId]);

  const keysQuery = useApiKeys(projectId);
  const summaryQuery = useUsageSummary(windowFilter);
  const timeseriesQuery = useUsageTimeseries({
    ...windowFilter,
    interval: activeRange.interval,
  });
  const logsQuery = useUsageLogs({
    ...windowFilter,
    limit: 20,
    cursor: currentCursor,
  });

  const keyNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const key of keysQuery.data ?? []) {
      map.set(key.id, key.name);
    }
    return map;
  }, [keysQuery.data]);

  const chartData = useMemo(
    () =>
      (timeseriesQuery.data ?? []).map((point) => ({
        ...point,
        label: formatBucketLabel(point.bucket, activeRange.interval),
        costNumber: Number(point.costUsd),
      })),
    [timeseriesQuery.data, activeRange.interval],
  );

  function selectRange(next: RangePreset) {
    setRangePreset(next);
    setAnchorMs(Date.now());
    setCursorStack([undefined]);
  }

  function selectApiKey(nextKeyId: string) {
    setSelectedKeyId(nextKeyId);
    setCursorStack([undefined]);
  }

  function handleRefresh() {
    setAnchorMs(Date.now());
    setCursorStack([undefined]);
  }

  const isTopError = summaryQuery.isError || timeseriesQuery.isError;
  const topError = summaryQuery.error ?? timeseriesQuery.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-neutral-900">
            Usage &amp; Request Logs
          </h2>
          <p className="mt-0.5 text-sm text-neutral-600">
            Inspect request volume, token spend, cache efficiency, and per-request audit logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Time range"
            className="inline-flex rounded-md border border-neutral-300 bg-white p-0.5"
          >
            {RANGE_OPTIONS.map((option) => {
              const active = option.id === rangePreset;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectRange(option.id)}
                  className={`h-7 rounded px-2.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-neutral-900 text-white"
                      : "text-neutral-600 hover:text-neutral-900"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <select
            aria-label="Filter by API key"
            value={selectedKeyId}
            onChange={(event) => selectApiKey(event.target.value)}
            className="h-8 rounded-md border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-800 focus:outline-2 focus:outline-accent"
          >
            <option value="">All API keys</option>
            {(keysQuery.data ?? []).map((key) => (
              <option key={key.id} value={key.id}>
                {key.name} ({key.keyPrefix}...)
              </option>
            ))}
          </select>

          <Button type="button" variant="secondary" size="sm" onClick={handleRefresh}>
            Refresh
          </Button>
        </div>
      </div>

      {isTopError && (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <Alert>{errorMessage(topError, "Could not load usage analytics.")}</Alert>
          <div className="mt-4">
            <Button
              variant="secondary"
              onClick={() => {
                void summaryQuery.refetch();
                void timeseriesQuery.refetch();
                void logsQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      {summaryQuery.isPending && !isTopError && (
        <div
          role="status"
          aria-label="Loading usage summary"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
          {[0, 1, 2, 3, 4, 5].map((card) => (
            <div
              key={card}
              className="rounded-lg border border-neutral-200 bg-white p-4 space-y-2"
            >
              <div className="h-3 w-20 animate-pulse rounded bg-neutral-100" />
              <div className="h-5 w-16 animate-pulse rounded bg-neutral-200" />
            </div>
          ))}
        </div>
      )}

      {summaryQuery.data && !isTopError && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <MetricCard
            label="Requests"
            value={summaryQuery.data.totalRequests.toLocaleString()}
          />
          <MetricCard
            label="Total tokens"
            value={summaryQuery.data.totalTokens.toLocaleString()}
          />
          <MetricCard label="Spend (USD)" value={formatCost(summaryQuery.data.costUsd)} />
          <MetricCard
            label="Cache hit rate"
            value={formatPercent(summaryQuery.data.cacheHitRate)}
          />
          <MetricCard
            label="Error rate"
            value={formatPercent(summaryQuery.data.errorRate)}
          />
          <MetricCard
            label="Avg latency"
            value={`${summaryQuery.data.avgLatencyMs.toLocaleString()} ms`}
          />
        </div>
      )}

      {!isTopError && (
        <section
          aria-label="Usage over time"
          className="rounded-lg border border-neutral-200 bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900">Traffic &amp; spend</h3>
              <p className="text-xs text-neutral-500">
                UTC {activeRange.interval === "hour" ? "hourly" : "daily"} buckets
              </p>
            </div>
            <div
              role="group"
              aria-label="Chart metric"
              className="inline-flex rounded-md border border-neutral-200 bg-neutral-50 p-0.5"
            >
              {METRIC_OPTIONS.map((metric) => {
                const active = metric.id === chartMetric;
                return (
                  <button
                    key={metric.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setChartMetric(metric.id)}
                    className={`h-7 rounded px-2.5 text-xs font-medium transition-colors ${
                      active
                        ? "bg-white text-neutral-900 shadow-2xs"
                        : "text-neutral-600 hover:text-neutral-900"
                    }`}
                  >
                    {metric.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 h-64 w-full">
            {timeseriesQuery.isPending ? (
              <div className="h-full w-full animate-pulse rounded bg-neutral-100" />
            ) : (
              <ResponsiveContainer
                width="100%"
                height="100%"
                initialDimension={{ width: 640, height: 256 }}
              >
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#e5e5e5" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: "#737373" }}
                    axisLine={{ stroke: "#e5e5e5" }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "#737373" }}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#ffffff",
                      border: "1px solid #e5e5e5",
                      borderRadius: "6px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey={chartMetric} fill="#4f46e5" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      )}

      <section aria-label="Request logs" className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-neutral-900">Request logs</h3>
          <span className="text-xs text-neutral-500">Newest first</span>
        </div>

        {logsQuery.isPending && (
          <div
            role="status"
            aria-label="Loading request logs"
            className="overflow-hidden rounded-lg border border-neutral-200 bg-white"
          >
            <div className="divide-y divide-neutral-200">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center justify-between px-4 py-3.5">
                  <div className="h-3.5 w-48 animate-pulse rounded bg-neutral-200" />
                  <div className="h-3.5 w-32 animate-pulse rounded bg-neutral-100" />
                </div>
              ))}
            </div>
          </div>
        )}

        {logsQuery.isError && (
          <div className="rounded-lg border border-neutral-200 bg-white p-6">
            <Alert>{errorMessage(logsQuery.error, "Could not load request logs.")}</Alert>
            <div className="mt-4">
              <Button variant="secondary" onClick={() => void logsQuery.refetch()}>
                Retry logs
              </Button>
            </div>
          </div>
        )}

        {!logsQuery.isPending &&
          !logsQuery.isError &&
          logsQuery.data &&
          logsQuery.data.data.length === 0 && (
            <div className="rounded-lg border border-neutral-200 bg-white px-6 py-10 text-center">
              <h4 className="text-sm font-semibold text-neutral-900">
                No requests logged in this window
              </h4>
              <p className="mx-auto mt-1 max-w-md text-sm text-neutral-600">
                Send a request to <span className="font-mono text-xs">/v1/chat/completions</span>{" "}
                with one of this project&apos;s API keys to see live token counts, cache hits, and
                latency here.
              </p>
            </div>
          )}

        {!logsQuery.isPending &&
          !logsQuery.isError &&
          logsQuery.data &&
          logsQuery.data.data.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-neutral-200 text-left text-sm">
                  <thead className="bg-neutral-50 text-xs font-medium text-neutral-500">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Time
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Request ID
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Model
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Key
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Status
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Cache
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        Tokens
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        Cost
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        Latency
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {logsQuery.data.data.map((entry) => {
                      const isClientDisconnect = entry.statusCode === 499;
                      const isErrorStatus = entry.statusCode >= 400 && !isClientDisconnect;
                      const statusTone = isErrorStatus
                        ? "danger"
                        : isClientDisconnect
                          ? "neutral"
                          : "success";
                      const keyLabel =
                        keyNameById.get(entry.apiKeyId) ?? `${entry.apiKeyId.slice(0, 8)}...`;
                      const showServed =
                        entry.servedModelSlug &&
                        entry.servedModelSlug !== entry.requestedModel;

                      return (
                        <tr key={entry.id} className="hover:bg-neutral-50/70">
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-600">
                            {formatTimestamp(entry.createdAt)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-neutral-600">
                            {entry.requestId}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-neutral-900">
                              <span>{entry.requestedModel}</span>
                              {showServed && (
                                <span className="text-neutral-500">
                                  &rarr; {entry.servedModelSlug}
                                </span>
                              )}
                              {entry.fallbackUsed && <Badge tone="neutral">Fallback</Badge>}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-600">
                            {keyLabel}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <Badge tone={statusTone}>
                              {entry.statusCode}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {entry.cacheHit ? (
                              <Badge tone="neutral">HIT</Badge>
                            ) : (
                              <span className="font-mono text-xs text-neutral-400">MISS</span>
                            )}
                          </td>
                          <td
                            className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-neutral-800"
                            title={entry.usageEstimated ? "Estimated usage" : undefined}
                          >
                            {entry.usageEstimated ? "~" : ""}
                            {entry.totalTokens.toLocaleString()}
                          </td>
                          <td
                            className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-neutral-800"
                            title={entry.usageEstimated ? "Estimated usage" : undefined}
                          >
                            {entry.usageEstimated ? "~" : ""}
                            {formatCost(entry.costUsd)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-neutral-600">
                            {entry.latencyMs.toLocaleString()} ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(cursorStack.length > 1 || logsQuery.data.nextCursor !== null) && (
                <div className="flex items-center justify-between border-t border-neutral-200 bg-neutral-50 px-4 py-2.5">
                  <span className="text-xs text-neutral-500">Page {cursorStack.length}</span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={cursorStack.length <= 1}
                      onClick={() => setCursorStack((stack) => stack.slice(0, -1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={logsQuery.data.nextCursor === null}
                      onClick={() => {
                        const next = logsQuery.data?.nextCursor;
                        if (next) {
                          setCursorStack((stack) => [...stack, next]);
                        }
                      }}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
      </section>
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="text-xs font-medium text-neutral-500">{label}</div>
      <div className="mt-1 font-mono text-lg font-semibold tracking-tight text-neutral-900">
        {value}
      </div>
    </div>
  );
}
