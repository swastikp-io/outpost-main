import {
  SUGGESTION_CATEGORY_LABELS,
  SUGGESTION_CATEGORIES,
  type Suggestion,
  type SuggestionCategory,
  type SuggestionStatus,
} from "@outpost/shared";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "../components/ui/Button.js";
import { SelectField } from "../components/ui/Field.js";
import { Pagination } from "../components/ui/Pagination.js";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/States.js";
import { useToast } from "../components/ui/toastContext.js";
import { usePermissions } from "../lib/usePermissions.js";
import { OnboardingApiError } from "../lib/suggestionsApi.js";
import {
  useCompleteSuggestion,
  useDismissSuggestion,
  useRefreshSuggestions,
  useSuggestionListPaged,
} from "../lib/useSuggestions.js";

function priorityLabel(priority: number): string {
  if (priority >= 70) return "High";
  if (priority >= 40) return "Medium";
  return "Low";
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const SUGGESTION_PAGE_SIZE = 20;

function parseSuggestionPage(raw: string | null): number {
  const num = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

export function MarketingSuggestionsPage() {
  const toast = useToast();
  const { canWrite } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const page = parseSuggestionPage(searchParams.get("page"));
  const offset = (page - 1) * SUGGESTION_PAGE_SIZE;

  const [categoryFilter, setCategoryFilter] = useState<SuggestionCategory | "all">("all");
  const [statusFilter, setStatusFilter] = useState<SuggestionStatus>("active");
  const refresh = useRefreshSuggestions();
  const dismiss = useDismissSuggestion();
  const complete = useCompleteSuggestion();

  function setPageParam(nextPage: number): void {
    const params = new URLSearchParams(searchParams);
    if (nextPage <= 1) params.delete("page");
    else params.set("page", String(nextPage));
    setSearchParams(params);
  }

  const filter = {
    limit: SUGGESTION_PAGE_SIZE,
    offset,
    status: statusFilter,
    ...(categoryFilter === "all" ? {} : { category: categoryFilter }),
  };
  const query = useSuggestionListPaged(filter);
  const suggestions = query.data?.suggestions ?? [];
  const total = query.data?.total ?? suggestions.length;

  async function handleRefresh(): Promise<void> {
    try {
      const refreshed = await refresh.mutateAsync();
      toast.push(
        refreshed.length > 0
          ? `${String(refreshed.length)} suggestion${refreshed.length === 1 ? "" : "s"} ready.`
          : "Suggestions are up to date.",
      );
    } catch (error) {
      toast.push(
        error instanceof OnboardingApiError ? error.message : "Refresh failed. Please try again.",
        "error",
      );
    }
  }

  async function handleCopy(suggestion: Suggestion): Promise<void> {
    const okCopy = await copyText(suggestion.suggestedPrompt);
    toast.push(
      okCopy
        ? "Prompt copied — paste it into Claude."
        : "Copy failed — select the prompt text manually.",
      okCopy ? "success" : "error",
    );
  }

  async function handleDismiss(suggestion: Suggestion): Promise<void> {
    try {
      await dismiss.mutateAsync(suggestion.id);
      toast.push("Suggestion dismissed. It won't be regenerated.");
    } catch (error) {
      toast.push(
        error instanceof OnboardingApiError ? error.message : "Dismiss failed. Please try again.",
        "error",
      );
    }
  }

  async function handleComplete(suggestion: Suggestion): Promise<void> {
    try {
      await complete.mutateAsync(suggestion.id);
      toast.push("Marked done.");
    } catch (error) {
      toast.push(
        error instanceof OnboardingApiError ? error.message : "Could not mark done.",
        "error",
      );
    }
  }

  const busy = refresh.isPending || dismiss.isPending || complete.isPending;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Suggestions</h1>
          <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
            Personalized next steps derived from your company profile, memory, approved content, and
            workflow history. Use Refresh suggestions to generate updates after context changes.
          </p>
        </div>
        {canWrite ? (
          <Button
            variant="primary"
            loading={refresh.isPending}
            disabled={busy}
            onClick={() => {
              void handleRefresh();
            }}
          >
            {refresh.isPending ? "Refreshing…" : "Refresh suggestions"}
          </Button>
        ) : null}
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          id="suggestion-category-filter"
          label="Category"
          value={categoryFilter}
          onChange={(value) => {
            setCategoryFilter(value as SuggestionCategory | "all");
            if (page !== 1) setPageParam(1);
          }}
        >
          <option value="all">All categories</option>
          {SUGGESTION_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {SUGGESTION_CATEGORY_LABELS[category]}
            </option>
          ))}
        </SelectField>
        <SelectField
          id="suggestion-status-filter"
          label="Status"
          value={statusFilter}
          onChange={(value) => {
            setStatusFilter(value as SuggestionStatus);
            if (page !== 1) setPageParam(1);
          }}
        >
          <option value="active">Active</option>
          <option value="dismissed">Dismissed</option>
          <option value="completed">Completed</option>
          <option value="superseded">Superseded</option>
        </SelectField>
      </div>

      {query.isPending ? (
        <LoadingState label="Loading suggestions…" />
      ) : query.isError ? (
        <ErrorState
          message={
            query.error instanceof OnboardingApiError
              ? query.error.message
              : "Could not load suggestions."
          }
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : suggestions.length === 0 ? (
        <EmptyState
          title={statusFilter === "active" ? "You're caught up" : "Nothing here"}
          description={
            statusFilter === "active"
              ? "No active suggestions right now. Refresh to regenerate from your latest company context."
              : "No suggestions have this status yet."
          }
        >
          {canWrite && statusFilter === "active" ? (
            <Button
              disabled={busy}
              onClick={() => {
                void handleRefresh();
              }}
            >
              Refresh suggestions
            </Button>
          ) : null}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          <ul className="space-y-4">
            {suggestions.map((suggestion) => (
              <li
                key={suggestion.id}
                className="border border-[var(--surface-border)] bg-[var(--surface-card)] p-5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold tracking-tight">{suggestion.title}</h2>
                  <span className="border border-[var(--surface-border)] px-2 py-0.5 text-xs font-medium text-[var(--text-muted)]">
                    {SUGGESTION_CATEGORY_LABELS[suggestion.category]}
                  </span>
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    {priorityLabel(suggestion.priority)} priority ({String(suggestion.priority)})
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">
                    {formatDate(suggestion.generatedAt)}
                  </span>
                </div>
                <p className="mt-2 text-sm">{suggestion.description}</p>
                <p className="mt-2 text-sm text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-primary)]">Why this matters: </span>
                  {suggestion.rationale}
                </p>
                <blockquote className="mt-3 bg-[var(--surface-bg)] p-3 text-sm whitespace-pre-line">
                  {suggestion.suggestedPrompt}
                </blockquote>
                {suggestion.evidence.length > 0 ? (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">
                    Based on: {suggestion.evidence.join(" · ")}
                  </p>
                ) : null}
                {suggestion.status === "active" ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      aria-label={`Copy prompt for ${suggestion.title}`}
                      disabled={busy}
                      onClick={() => {
                        void handleCopy(suggestion);
                      }}
                    >
                      Copy prompt
                    </Button>
                    {canWrite ? (
                      <>
                        <Button
                          aria-label={`Dismiss suggestion ${suggestion.title}`}
                          disabled={busy}
                          onClick={() => {
                            void handleDismiss(suggestion);
                          }}
                        >
                          Dismiss
                        </Button>
                        <Button
                          aria-label={`Mark suggestion done ${suggestion.title}`}
                          disabled={busy}
                          onClick={() => {
                            void handleComplete(suggestion);
                          }}
                        >
                          Mark done
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">
                    {suggestion.status === "dismissed" && suggestion.dismissedAt
                      ? `Dismissed ${formatDate(suggestion.dismissedAt)}`
                      : suggestion.status === "completed" && suggestion.completedAt
                        ? `Completed ${formatDate(suggestion.completedAt)}`
                        : `Status: ${suggestion.status}`}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <Pagination
            total={total}
            limit={SUGGESTION_PAGE_SIZE}
            offset={offset}
            label="Suggestions pagination"
            onOffsetChange={(nextOffset) => {
              setPageParam(Math.floor(nextOffset / SUGGESTION_PAGE_SIZE) + 1);
            }}
          />
        </div>
      )}
    </div>
  );
}
