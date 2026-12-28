import { useMemo, useState, type FormEvent } from "react";
import { useParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ApiError } from "@/lib/api";
import { groupRoutingChains, type CatalogModel, type RoutingChain } from "./api";
import {
  useCatalogModels,
  useDeleteRoutingChain,
  useRoutingRules,
  useSaveRoutingChain,
} from "./hooks";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

function formatModelCost(model: CatalogModel): string {
  const inCost = Number(model.inputCostPer1m);
  const outCost = Number(model.outputCostPer1m);
  if (inCost === 0 && outCost === 0) {
    return "free";
  }
  return `$${inCost.toFixed(2)} / $${outCost.toFixed(2)} per 1M`;
}

export function RoutingPage() {
  const { projectId = "" } = useParams();
  const rulesQuery = useRoutingRules(projectId);
  const catalogQuery = useCatalogModels();
  const saveMutation = useSaveRoutingChain(projectId);
  const deleteMutation = useDeleteRoutingChain(projectId);

  const chains = useMemo(
    () => groupRoutingChains(rulesQuery.data ?? []),
    [rulesQuery.data],
  );

  const catalogBySlug = useMemo(() => {
    const map = new Map<string, CatalogModel>();
    for (const model of catalogQuery.data ?? []) {
      map.set(model.slug, model);
    }
    return map;
  }, [catalogQuery.data]);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRequestedModel, setEditingRequestedModel] = useState<string | null>(null);
  const [requestedModel, setRequestedModel] = useState("");
  const [targetModels, setTargetModels] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | undefined>();

  const [deletingChain, setDeletingChain] = useState<RoutingChain | null>(null);

  const catalogModels = catalogQuery.data ?? [];

  function openCreate() {
    saveMutation.reset();
    setEditingRequestedModel(null);
    setRequestedModel("");
    setTargetModels(catalogModels[0] ? [catalogModels[0].slug] : [""]);
    setFormError(undefined);
    setEditorOpen(true);
  }

  function openEdit(chain: RoutingChain) {
    saveMutation.reset();
    setEditingRequestedModel(chain.requestedModel);
    setRequestedModel(chain.requestedModel);
    setTargetModels(chain.targets.map((target) => target.slug));
    setFormError(undefined);
    setEditorOpen(true);
  }

  function addFallbackStep() {
    const used = new Set(targetModels);
    const nextAvailable = catalogModels.find((model) => !used.has(model.slug));
    setTargetModels((current) => [
      ...current,
      nextAvailable ? nextAvailable.slug : (catalogModels[0]?.slug ?? ""),
    ]);
  }

  function updateStep(index: number, slug: string) {
    setTargetModels((current) =>
      current.map((item, idx) => (idx === index ? slug : item)),
    );
  }

  function moveStep(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= targetModels.length) {
      return;
    }
    setTargetModels((current) => {
      const copy = [...current];
      const temp = copy[index]!;
      copy[index] = copy[targetIndex]!;
      copy[targetIndex] = temp;
      return copy;
    });
  }

  function removeStep(index: number) {
    setTargetModels((current) => current.filter((_item, idx) => idx !== index));
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedRequested = requestedModel.trim();
    if (!trimmedRequested) {
      setFormError("Requested model or alias is required.");
      return;
    }
    if (trimmedRequested.length > 120) {
      setFormError("Requested model must be 120 characters or fewer.");
      return;
    }
    const cleanedTargets = targetModels.map((slug) => slug.trim()).filter(Boolean);
    if (cleanedTargets.length === 0) {
      setFormError("Select at least one target model.");
      return;
    }
    if (new Set(cleanedTargets).size !== cleanedTargets.length) {
      setFormError("Each target model in a fallback chain must be unique.");
      return;
    }
    setFormError(undefined);

    try {
      await saveMutation.mutateAsync({
        requestedModel: trimmedRequested,
        targetModels: cleanedTargets,
      });
      setEditorOpen(false);
    } catch {
      // Mutation error rendered inline.
    }
  }

  function openDelete(chain: RoutingChain) {
    deleteMutation.reset();
    setDeletingChain(chain);
  }

  async function handleDelete() {
    if (!deletingChain) {
      return;
    }
    try {
      await deleteMutation.mutateAsync(deletingChain.requestedModel);
      setDeletingChain(null);
    } catch {
      // Mutation error rendered inline.
    }
  }

  const isPending = rulesQuery.isPending || catalogQuery.isPending;
  const isError = rulesQuery.isError || catalogQuery.isError;
  const combinedError = rulesQuery.error ?? catalogQuery.error;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-neutral-900">
            Routing &amp; Fallback
          </h2>
          <p className="mt-0.5 max-w-2xl text-sm text-neutral-600">
            Map a requested model slug or custom alias (such as{" "}
            <span className="font-mono text-xs text-neutral-800">default</span>) to an ordered
            chain of upstream models. If step 1 fails, the gateway automatically retries the next
            model in order.
          </p>
        </div>
        <Button onClick={openCreate} disabled={isPending || isError}>
          Add rule
        </Button>
      </div>

      {isPending && (
        <div
          role="status"
          aria-label="Loading routing rules"
          className="overflow-hidden rounded-lg border border-neutral-200 bg-white"
        >
          <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-3">
            <div className="h-3.5 w-40 animate-pulse rounded bg-neutral-200" />
          </div>
          <div className="divide-y divide-neutral-200">
            {[0, 1].map((row) => (
              <div key={row} className="flex items-center justify-between px-4 py-4">
                <div className="space-y-2">
                  <div className="h-3.5 w-36 animate-pulse rounded bg-neutral-200" />
                  <div className="h-3 w-72 animate-pulse rounded bg-neutral-100" />
                </div>
                <div className="h-7 w-24 animate-pulse rounded bg-neutral-100" />
              </div>
            ))}
          </div>
        </div>
      )}

      {isError && (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <Alert>{errorMessage(combinedError, "Could not load routing configuration.")}</Alert>
          <div className="mt-4">
            <Button
              variant="secondary"
              onClick={() => {
                void rulesQuery.refetch();
                void catalogQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      {!isPending && !isError && catalogModels.length === 0 && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm text-neutral-700">
          No enabled models are seeded in the database yet. Run{" "}
          <code className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs">
            npm run db:seed --workspace=apps/api
          </code>{" "}
          to populate the model catalog before creating fallback chains.
        </div>
      )}

      {!isPending && !isError && chains.length === 0 && (
        <div className="rounded-lg border border-neutral-200 bg-white px-6 py-12 text-center">
          <h3 className="text-sm font-semibold text-neutral-900">No fallback rules configured</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-neutral-600">
            Without custom rules, requests match an enabled model slug directly without automatic
            failover. Add a rule to define primary and backup models.
          </p>
          {catalogModels.length > 0 && (
            <div className="mt-5">
              <Button onClick={openCreate}>Add rule</Button>
            </div>
          )}
        </div>
      )}

      {!isPending && !isError && chains.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full divide-y divide-neutral-200 text-left text-sm">
            <thead className="bg-neutral-50 text-xs font-medium text-neutral-500">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Requested model
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Ordered fallback chain
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {chains.map((chain) => (
                <tr key={chain.requestedModel} className="hover:bg-neutral-50/70">
                  <td className="px-4 py-3.5 align-top font-mono text-xs font-medium text-neutral-900">
                    {chain.requestedModel}
                  </td>
                  <td className="px-4 py-3.5">
                    <ol className="flex flex-wrap items-center gap-2">
                      {chain.targets.map((target, index) => {
                        const catalogEntry = catalogBySlug.get(target.slug);
                        return (
                          <li key={target.id} className="flex items-center gap-2">
                            {index > 0 && (
                              <span aria-hidden="true" className="text-xs text-neutral-400">
                                &rarr;
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs">
                              <span className="font-mono text-neutral-500">{index + 1}.</span>
                              <span className="font-mono font-medium text-neutral-900">
                                {target.slug}
                              </span>
                              {catalogEntry && (
                                <Badge tone="neutral">{catalogEntry.provider}</Badge>
                              )}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  </td>
                  <td className="px-4 py-3.5 align-top">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Edit ${chain.requestedModel}`}
                        onClick={() => openEdit(chain)}
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete ${chain.requestedModel}`}
                        className="text-red-700 hover:bg-red-50 hover:text-red-800"
                        onClick={() => openDelete(chain)}
                      >
                        Delete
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
        open={editorOpen}
        title={editingRequestedModel ? "Edit fallback rule" : "Add fallback rule"}
        description="Requests matching this model name try step 1 first and fall back down the list on upstream errors."
        onClose={() => setEditorOpen(false)}
      >
        <form onSubmit={handleSave} noValidate className="space-y-4">
          {(formError || saveMutation.isError) && (
            <Alert>
              {formError ?? errorMessage(saveMutation.error, "Could not save routing rule.")}
            </Alert>
          )}

          <Field
            label="Requested model or alias"
            name="requestedModel"
            list="catalog-model-slugs"
            placeholder="default or llama-3.3-70b-versatile"
            value={requestedModel}
            disabled={editingRequestedModel !== null}
            onChange={(event) => setRequestedModel(event.target.value)}
            hint={
              editingRequestedModel
                ? "To change the requested model name, create a new rule and delete this one."
                : "Use an exact catalog model slug or a custom alias your app sends in `model`."
            }
          />
          <datalist id="catalog-model-slugs">
            {catalogModels.map((model) => (
              <option key={model.id} value={model.slug} />
            ))}
          </datalist>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-neutral-900">Target models in order</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={addFallbackStep}
                disabled={
                  catalogModels.length === 0 || targetModels.length >= catalogModels.length
                }
              >
                Add fallback step
              </Button>
            </div>

            <div className="space-y-2">
              {targetModels.map((selectedSlug, index) => (
                <div
                  key={index}
                  className="flex items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 p-2"
                >
                  <span className="w-6 text-center font-mono text-xs font-medium text-neutral-500">
                    {index + 1}.
                  </span>
                  <select
                    aria-label={`Step ${index + 1} target model`}
                    value={selectedSlug}
                    onChange={(event) => updateStep(index, event.target.value)}
                    className="h-8 flex-1 rounded border border-neutral-300 bg-white px-2 font-mono text-xs text-neutral-900 focus:outline-2 focus:outline-accent"
                  >
                    {catalogModels.length === 0 && <option value="">No models available</option>}
                    {catalogModels.map((model) => (
                      <option key={model.id} value={model.slug}>
                        {model.slug} ({model.provider} - {formatModelCost(model)})
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label={`Move step ${index + 1} up`}
                      disabled={index === 0}
                      onClick={() => moveStep(index, -1)}
                    >
                      Up
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label={`Move step ${index + 1} down`}
                      disabled={index === targetModels.length - 1}
                      onClick={() => moveStep(index, 1)}
                    >
                      Down
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove step ${index + 1}`}
                      disabled={targetModels.length <= 1}
                      onClick={() => removeStep(index)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditorOpen(false)}
              disabled={saveMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={saveMutation.isPending}
              disabled={catalogModels.length === 0}
            >
              Save rule
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={deletingChain !== null}
        title="Delete fallback rule"
        description="Requests for this model name will revert to direct slug matching with no automatic fallback."
        onClose={() => setDeletingChain(null)}
      >
        {deletingChain && (
          <div className="space-y-4">
            {deleteMutation.isError && (
              <Alert>{errorMessage(deleteMutation.error, "Could not delete routing rule.")}</Alert>
            )}
            <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2.5 font-mono text-xs text-neutral-900">
              {deletingChain.requestedModel}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDeletingChain(null)}
                disabled={deleteMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={deleteMutation.isPending}
                onClick={() => void handleDelete()}
              >
                Delete rule
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
