import { useState, type FormEvent } from "react";
import { useParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ApiError } from "@/lib/api";
import type { ApiKeyItem, CreatedApiKey } from "./api";
import { useApiKeys, useCreateApiKey, useRevokeApiKey } from "./hooks";

interface CreateFormErrors {
  name?: string;
  rateLimitRpm?: string;
  monthlyBudgetUsd?: string;
}

function formatDate(iso: string | null | undefined, emptyLabel = "Never"): string {
  if (!iso) {
    return emptyLabel;
  }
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

function formatBudget(usd: string | null): string {
  if (!usd) {
    return "No cap";
  }
  const num = Number(usd);
  return Number.isFinite(num) ? `$${num.toFixed(2)}` : `$${usd}`;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

export function ApiKeysPage() {
  const { projectId = "" } = useParams();
  const { data: keys, isPending, isError, error, refetch } = useApiKeys(projectId);
  const createMutation = useCreateApiKey(projectId);
  const revokeMutation = useRevokeApiKey(projectId);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [rateLimitRpm, setRateLimitRpm] = useState("60");
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState("");
  const [formErrors, setFormErrors] = useState<CreateFormErrors>({});

  const [issuedKey, setIssuedKey] = useState<CreatedApiKey | null>(null);
  const [copied, setCopied] = useState(false);

  const [revoking, setRevoking] = useState<ApiKeyItem | null>(null);

  function openCreate() {
    createMutation.reset();
    setName("");
    setRateLimitRpm("60");
    setMonthlyBudgetUsd("");
    setFormErrors({});
    setCreateOpen(true);
  }

  function validateCreate(): CreateFormErrors {
    const next: CreateFormErrors = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      next.name = "Key name is required.";
    } else if (trimmedName.length > 120) {
      next.name = "Key name must be 120 characters or fewer.";
    }

    const rpm = Number(rateLimitRpm);
    if (!rateLimitRpm.trim() || !Number.isInteger(rpm) || rpm < 1 || rpm > 10_000) {
      next.rateLimitRpm = "Enter an integer between 1 and 10,000 RPM.";
    }

    const trimmedBudget = monthlyBudgetUsd.trim();
    if (trimmedBudget && !/^\d+(\.\d{1,6})?$/.test(trimmedBudget)) {
      next.monthlyBudgetUsd = "Enter a valid USD amount (for example 25 or 25.00).";
    }

    return next;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateCreate();
    setFormErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    try {
      const created = await createMutation.mutateAsync({
        name: name.trim(),
        rateLimitRpm: Number(rateLimitRpm),
        monthlyBudgetUsd: monthlyBudgetUsd.trim() ? monthlyBudgetUsd.trim() : null,
      });
      setCreateOpen(false);
      setCopied(false);
      setIssuedKey(created);
    } catch {
      // Mutation error rendered in modal.
    }
  }

  async function handleCopy() {
    if (!issuedKey) {
      return;
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(issuedKey.key);
      setCopied(true);
    }
  }

  function openRevoke(item: ApiKeyItem) {
    revokeMutation.reset();
    setRevoking(item);
  }

  async function handleRevoke() {
    if (!revoking) {
      return;
    }
    try {
      await revokeMutation.mutateAsync(revoking.id);
      setRevoking(null);
    } catch {
      // Mutation error rendered in modal.
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-neutral-900">API Keys</h2>
          <p className="mt-0.5 text-sm text-neutral-600">
            Authenticate calls to <span className="font-mono text-xs">/v1/chat/completions</span>{" "}
            and <span className="font-mono text-xs">/v1/models</span>. Secret keys are hashed at
            rest and shown only once on creation.
          </p>
        </div>
        <Button onClick={openCreate}>Create key</Button>
      </div>

      {isPending && (
        <div
          role="status"
          aria-label="Loading API keys"
          className="overflow-hidden rounded-lg border border-neutral-200 bg-white"
        >
          <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-3">
            <div className="h-3.5 w-36 animate-pulse rounded bg-neutral-200" />
          </div>
          <div className="divide-y divide-neutral-200">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center justify-between px-4 py-3.5">
                <div className="space-y-2">
                  <div className="h-3.5 w-36 animate-pulse rounded bg-neutral-200" />
                  <div className="h-3 w-48 animate-pulse rounded bg-neutral-100" />
                </div>
                <div className="h-7 w-20 animate-pulse rounded bg-neutral-100" />
              </div>
            ))}
          </div>
        </div>
      )}

      {isError && (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <Alert>{errorMessage(error, "Could not load API keys.")}</Alert>
          <div className="mt-4">
            <Button variant="secondary" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        </div>
      )}

      {!isPending && !isError && keys && keys.length === 0 && (
        <div className="rounded-lg border border-neutral-200 bg-white px-6 py-12 text-center">
          <h3 className="text-sm font-semibold text-neutral-900">No API keys yet</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-neutral-600">
            Issue your first key to start sending OpenAI-compatible requests through this project.
          </p>
          <div className="mt-5">
            <Button onClick={openCreate}>Create key</Button>
          </div>
        </div>
      )}

      {!isPending && !isError && keys && keys.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-200 text-left text-sm">
              <thead className="bg-neutral-50 text-xs font-medium text-neutral-500">
                <tr>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    Name
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    Key prefix
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    Rate limit
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    Budget (USD)
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    Last used
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    Created
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {keys.map((item) => {
                  const isRevoked = item.revokedAt !== null;
                  return (
                    <tr
                      key={item.id}
                      className={isRevoked ? "bg-neutral-50/60 text-neutral-500" : "hover:bg-neutral-50/70"}
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-neutral-900">
                        {item.name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-neutral-600">
                        {item.keyPrefix}...
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-neutral-700">
                        {item.rateLimitRpm} RPM
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-neutral-600">
                        {formatBudget(item.monthlyBudgetUsd)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {isRevoked ? (
                          <Badge tone="danger">Revoked</Badge>
                        ) : (
                          <Badge tone="success">Active</Badge>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-neutral-600">
                        {formatDate(item.lastUsedAt, "Never")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-neutral-600">
                        {formatDate(item.createdAt, "-")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {!isRevoked && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Revoke ${item.name}`}
                            className="text-red-700 hover:bg-red-50 hover:text-red-800"
                            onClick={() => openRevoke(item)}
                          >
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={createOpen}
        title="Create API key"
        description="Set a descriptive label and per-minute rate limit for this key."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreate} noValidate className="space-y-4">
          {createMutation.isError && (
            <Alert>{errorMessage(createMutation.error, "Could not create API key.")}</Alert>
          )}
          <Field
            label="Name"
            name="name"
            autoFocus
            placeholder="backend-worker"
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={formErrors.name}
          />
          <Field
            label="Rate limit (requests per minute)"
            name="rateLimitRpm"
            type="number"
            min={1}
            max={10000}
            value={rateLimitRpm}
            onChange={(event) => setRateLimitRpm(event.target.value)}
            hint="Enforced per key in Redis (1 to 10,000 RPM)."
            error={formErrors.rateLimitRpm}
          />
          <Field
            label="Monthly budget in USD (optional)"
            name="monthlyBudgetUsd"
            inputMode="decimal"
            placeholder="Leave blank for no cap"
            value={monthlyBudgetUsd}
            onChange={(event) => setMonthlyBudgetUsd(event.target.value)}
            hint="Enforced per UTC calendar month; requests return 429 once cumulative spend reaches this cap."
            error={formErrors.monthlyBudgetUsd}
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
              Create key
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={issuedKey !== null}
        title="Save your secret key"
        description="Copy this key now. For security, we store only its SHA-256 hash and cannot show it again."
        onClose={() => setIssuedKey(null)}
      >
        {issuedKey && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="issued-secret-key"
                className="block text-xs font-medium text-neutral-600"
              >
                Secret key for {issuedKey.name}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="issued-secret-key"
                  readOnly
                  value={issuedKey.key}
                  onFocus={(event) => event.currentTarget.select()}
                  className="block h-9 w-full rounded-md border border-neutral-300 bg-neutral-50 px-3 font-mono text-xs text-neutral-900 focus:outline-2 focus:outline-accent"
                />
                <Button type="button" variant="secondary" onClick={() => void handleCopy()}>
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <Button type="button" onClick={() => setIssuedKey(null)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={revoking !== null}
        title="Revoke API key"
        description="Any service using this key will immediately start receiving 401 Unauthorized responses. This action cannot be undone."
        onClose={() => setRevoking(null)}
      >
        {revoking && (
          <div className="space-y-4">
            {revokeMutation.isError && (
              <Alert>{errorMessage(revokeMutation.error, "Could not revoke API key.")}</Alert>
            )}
            <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm">
              <div className="font-medium text-neutral-900">{revoking.name}</div>
              <div className="mt-0.5 font-mono text-xs text-neutral-600">
                {revoking.keyPrefix}...
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setRevoking(null)}
                disabled={revokeMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={revokeMutation.isPending}
                onClick={() => void handleRevoke()}
              >
                Revoke key
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
