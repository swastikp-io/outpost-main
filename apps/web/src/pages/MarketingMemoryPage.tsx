import {
  MEMORY_TYPE_LABELS,
  MEMORY_TYPES,
  SaveMemoryInputSchema,
  UpdateMemoryInputSchema,
  type CompanyMemoryEntry,
  type MemoryApprovalStatus,
  type MemoryType,
} from "@outpost/shared";
import { useEffect, useState, type SubmitEvent } from "react";
import { useSearchParams } from "react-router";
import type { z } from "zod";
import { Button } from "../components/ui/Button.js";
import { SelectField, TextField, type FieldErrors } from "../components/ui/Field.js";
import { Modal } from "../components/ui/Modal.js";
import { Pagination } from "../components/ui/Pagination.js";
import { DetailList, DetailRow } from "../components/ui/Section.js";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/States.js";
import { useToast } from "../components/ui/toastContext.js";
import {
  issuesToFieldErrors,
  OnboardingApiError,
  type MemoryListFilter,
  type MemoryTransition,
} from "../lib/memoryApi.js";
import {
  useCreateMemory,
  useMemoryListPaged,
  useMemoryTransition,
  useSupersedeMemory,
  useUpdateMemory,
} from "../lib/useMemory.js";
import { usePermissions } from "../lib/usePermissions.js";

const APPROVAL_LABELS: Record<MemoryApprovalStatus, string> = {
  unverified: "Unverified hypothesis",
  user_approved: "User approved",
  verified: "Verified fact",
  rejected: "Rejected",
};

const APPROVAL_BADGE_CLASSES: Record<MemoryApprovalStatus, string> = {
  unverified: "border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-300",
  user_approved:
    "border-emerald-300 text-emerald-700 dark:border-emerald-700 dark:text-emerald-300",
  verified: "border-emerald-300 text-emerald-700 dark:border-emerald-700 dark:text-emerald-300",
  rejected: "border-red-300 text-red-700 dark:border-red-800 dark:text-red-400",
};

function formatDate(value: string | null): string {
  if (!value) return "Not set";
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function isOutdated(entry: CompanyMemoryEntry): boolean {
  return (
    entry.archivedAt !== null ||
    entry.supersededBy !== null ||
    (entry.expirationAt !== null && new Date(entry.expirationAt).getTime() <= Date.now())
  );
}

function ApprovalBadge({ status }: { status: MemoryApprovalStatus }) {
  return (
    <span
      className={`inline-flex border px-2 py-0.5 text-xs font-medium ${APPROVAL_BADGE_CLASSES[status]}`}
    >
      {APPROVAL_LABELS[status]}
    </span>
  );
}

type EditorMode = "create" | "edit" | "supersede";

function parsePayload(
  schema: z.ZodType,
  payload: Record<string, unknown>,
): { ok: boolean; errors: FieldErrors } {
  const result = schema.safeParse(payload);
  if (result.success) return { ok: true, errors: {} };
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join(".");
    if (field !== "" && !(field in errors)) errors[field] = issue.message;
  }
  return { ok: false, errors };
}

function MemoryEditorDialog({
  mode,
  entry,
  onClose,
}: {
  mode: EditorMode;
  entry: CompanyMemoryEntry | null;
  onClose: () => void;
}) {
  const createMutation = useCreateMemory();
  const updateMutation = useUpdateMemory();
  const supersedeMutation = useSupersedeMemory();
  const toast = useToast();
  const [values, setValues] = useState({
    memoryType: entry?.memoryType ?? "company_fact",
    title: entry?.title ?? "",
    content: entry?.content ?? "",
    source: entry?.source ?? "",
    sourceReference: entry?.sourceReference ?? "",
    confidence: entry ? String(entry.confidence) : "0.5",
    expirationDate: entry?.expirationAt ? entry.expirationAt.slice(0, 10) : "",
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const saving =
    createMutation.isPending || updateMutation.isPending || supersedeMutation.isPending;

  function set(field: keyof typeof values) {
    return (value: string) => {
      setValues((prev) => ({ ...prev, [field]: value }));
      setErrors((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)),
      );
    };
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const confidence = Number(values.confidence);
    const expirationAt =
      values.expirationDate === ""
        ? mode === "edit"
          ? null
          : undefined
        : new Date(`${values.expirationDate}T00:00:00.000Z`).toISOString();
    const payload: Record<string, unknown> = {
      memoryType: values.memoryType,
      title: values.title,
      content: values.content,
      source: values.source,
      sourceReference: values.sourceReference,
      confidence,
      ...(expirationAt !== undefined ? { expirationAt } : {}),
    };
    const validation = parsePayload(
      mode === "edit" ? UpdateMemoryInputSchema : SaveMemoryInputSchema,
      payload,
    );
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }
    setBanner(null);
    try {
      if (mode === "create") {
        await createMutation.mutateAsync(payload);
        toast.push("Memory saved as unverified.");
      } else if (mode === "edit" && entry) {
        await updateMutation.mutateAsync({ id: entry.id, payload });
        toast.push("Memory updated.");
      } else if (mode === "supersede" && entry) {
        await supersedeMutation.mutateAsync({ id: entry.id, payload });
        toast.push("Memory superseded — the new entry is now current.");
      }
      onClose();
    } catch (error) {
      if (error instanceof OnboardingApiError) {
        setErrors(issuesToFieldErrors(error.issues));
        setBanner(error.message);
      } else {
        setBanner("Saving failed. Your text is still here — please try again.");
      }
    }
  }

  const title =
    mode === "create"
      ? "New memory"
      : mode === "supersede"
        ? "Supersede this memory"
        : "Edit memory";

  return (
    <Modal
      open
      title={title}
      description={
        mode === "supersede"
          ? "Creates a replacement entry and marks this one superseded (excluded from default retrieval)."
          : "New memories start as unverified hypotheses unless you approve them. Nothing here is auto-verified."
      }
      onClose={onClose}
      busy={saving}
      footer={
        <>
          <Button
            disabled={saving}
            onClick={() => {
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button type="submit" form="memory-editor-form" variant="primary" loading={saving}>
            {saving ? "Saving…" : mode === "create" ? "Save memory" : "Save changes"}
          </Button>
        </>
      }
    >
      <form
        id="memory-editor-form"
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        {banner ? (
          <p
            role="alert"
            className="border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
          >
            {banner} Your changes are preserved — fix them and save again.
          </p>
        ) : null}
        <SelectField
          id="memory-type"
          label="Memory type"
          required
          value={values.memoryType}
          onChange={set("memoryType")}
          error={errors.memoryType}
        >
          {MEMORY_TYPES.map((type) => (
            <option key={type} value={type}>
              {MEMORY_TYPE_LABELS[type]}
            </option>
          ))}
        </SelectField>
        <TextField
          id="memory-title"
          label="Title"
          required
          value={values.title}
          onChange={set("title")}
          error={errors.title}
        />
        <TextField
          id="memory-content"
          label="Content"
          required
          textarea
          rows={5}
          value={values.content}
          onChange={set("content")}
          error={errors.content}
        />
        <TextField
          id="memory-source"
          label="Source"
          value={values.source}
          onChange={set("source")}
          error={errors.source}
          hint="e.g. claude-conversation, customer-interview, pricing-page"
        />
        <TextField
          id="memory-source-reference"
          label="Source reference"
          value={values.sourceReference}
          onChange={set("sourceReference")}
          error={errors.sourceReference}
          hint="Pointer to the source record (call id, URL, document) — optional"
        />
        <TextField
          id="memory-confidence"
          label="Confidence (0 to 1)"
          type="number"
          value={values.confidence}
          onChange={set("confidence")}
          error={errors.confidence}
        />
        <TextField
          id="memory-expiration"
          label="Expires on (optional)"
          type="date"
          value={values.expirationDate}
          onChange={set("expirationDate")}
          error={errors.expirationAt}
        />
      </form>
    </Modal>
  );
}

function ViewMemoryDialog({
  entry,
  canEdit,
  onClose,
  onEdit,
  onSupersede,
}: {
  entry: CompanyMemoryEntry;
  canEdit: boolean;
  onClose: () => void;
  onEdit: (entry: CompanyMemoryEntry) => void;
  onSupersede: (entry: CompanyMemoryEntry) => void;
}) {
  return (
    <Modal
      open
      title={entry.title}
      description={`${MEMORY_TYPE_LABELS[entry.memoryType]} · ${APPROVAL_LABELS[entry.approvalStatus]}`}
      onClose={onClose}
      footer={
        canEdit && entry.archivedAt === null ? (
          <>
            <Button
              onClick={() => {
                onSupersede(entry);
              }}
            >
              Supersede…
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                onEdit(entry);
              }}
            >
              Edit memory
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-5">
        <p className="bg-[var(--surface-bg)] p-4 text-sm whitespace-pre-line">{entry.content}</p>
        <DetailList>
          <DetailRow label="Approval status" value={APPROVAL_LABELS[entry.approvalStatus]} />
          <DetailRow label="Confidence" value={String(Math.round(entry.confidence * 100)) + "%"} />
          <DetailRow label="Source" value={entry.source} />
          <DetailRow label="Source reference" value={entry.sourceReference} />
          <DetailRow label="Created" value={formatDate(entry.createdAt)} />
          <DetailRow label="Updated" value={formatDate(entry.updatedAt)} />
          <DetailRow label="Last accessed" value={formatDate(entry.lastAccessedAt)} />
          <DetailRow label="Expires" value={formatDate(entry.expirationAt)} />
          <DetailRow
            label="Supersession"
            value={
              entry.supersededBy
                ? `Superseded by ${entry.supersededBy}`
                : entry.supersedesId
                  ? `Supersedes ${entry.supersedesId}`
                  : "Current"
            }
          />
          <DetailRow
            label="Archived"
            value={entry.archivedAt ? formatDate(entry.archivedAt) : "No"}
          />
        </DetailList>
        {entry.approvalStatus === "unverified" ? (
          <p className="text-sm text-[var(--text-muted)]" role="note">
            This entry is an unverified hypothesis — approve it before treating it as fact.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

const CONFIRM_COPY: Record<MemoryTransition, { title: string; body: string; confirm: string }> = {
  approve: {
    title: "Approve this insight?",
    body: "It will be marked user-approved and becomes usable as company memory. Unverified hypotheses must be approved before Claude treats them as knowledge.",
    confirm: "Approve insight",
  },
  verify: {
    title: "Verify this memory?",
    body: "It will be marked as a verified fact. Only do this when the source actually confirms it.",
    confirm: "Verify memory",
  },
  reject: {
    title: "Reject this memory?",
    body: "Rejected entries are excluded from retrieval. The record is kept for audit.",
    confirm: "Reject memory",
  },
  archive: {
    title: "Archive this memory?",
    body: "Archived entries leave active retrieval but keep their history and provenance.",
    confirm: "Archive memory",
  },
};

const MEMORY_PAGE_SIZE = 20;

function parseMemoryPage(raw: string | null): number {
  const num = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

export function MarketingMemoryPage() {
  const toast = useToast();
  const { canWrite, canApprove } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const page = parseMemoryPage(searchParams.get("page"));
  const offset = (page - 1) * MEMORY_PAGE_SIZE;

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<MemoryType | "all">("all");
  const [statusFilter, setStatusFilter] = useState<MemoryApprovalStatus | "all">("all");
  const [includeOutdated, setIncludeOutdated] = useState(false);
  const [editor, setEditor] = useState<{
    mode: "create" | "edit" | "supersede";
    entry: CompanyMemoryEntry | null;
  } | null>(null);
  const [viewItem, setViewItem] = useState<CompanyMemoryEntry | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    action: MemoryTransition;
    entry: CompanyMemoryEntry;
  } | null>(null);
  const transition = useMemoryTransition();

  function setPageParam(nextPage: number): void {
    const params = new URLSearchParams(searchParams);
    if (nextPage <= 1) params.delete("page");
    else params.set("page", String(nextPage));
    setSearchParams(params);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [searchInput]);

  const filter: MemoryListFilter = {
    limit: MEMORY_PAGE_SIZE,
    offset,
    includeOutdated,
    ...(typeFilter === "all" ? {} : { memoryType: typeFilter }),
    ...(statusFilter === "all" ? {} : { approvalStatus: statusFilter }),
    ...(debouncedSearch !== "" ? { q: debouncedSearch } : {}),
  };
  const query = useMemoryListPaged(filter);
  const entries = query.data?.entries ?? [];
  const total = query.data?.total ?? entries.length;
  const hasFilters =
    debouncedSearch !== "" || typeFilter !== "all" || statusFilter !== "all" || includeOutdated;

  async function runTransition(): Promise<void> {
    if (!confirmAction) return;
    try {
      await transition.mutateAsync({ id: confirmAction.entry.id, action: confirmAction.action });
      toast.push(
        confirmAction.action === "approve"
          ? "Insight approved."
          : confirmAction.action === "verify"
            ? "Memory verified."
            : confirmAction.action === "reject"
              ? "Memory rejected."
              : "Memory archived.",
      );
      setConfirmAction(null);
    } catch (error) {
      toast.push(
        error instanceof OnboardingApiError
          ? error.message
          : "That action failed. Please try again.",
        "error",
      );
    }
  }

  const smallButtonClass = "px-2 py-1";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Marketing memory</h1>
          <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
            Structured, source-attributed company intelligence Claude retrieves across
            conversations. Unverified entries are hypotheses — approve them before they count as
            knowledge; superseded or expired facts leave retrieval automatically.
          </p>
        </div>
        {canWrite ? (
          <Button
            variant="primary"
            onClick={() => {
              setEditor({ mode: "create", entry: null });
            }}
          >
            New memory
          </Button>
        ) : null}
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextField
          id="memory-search"
          label="Search memories"
          type="search"
          value={searchInput}
          placeholder="Search title, content, source…"
          onChange={(value) => {
            setSearchInput(value);
            if (page !== 1) setPageParam(1);
          }}
        />
        <SelectField
          id="memory-type-filter"
          label="Type"
          value={typeFilter}
          onChange={(value) => {
            setTypeFilter(value as MemoryType | "all");
            if (page !== 1) setPageParam(1);
          }}
        >
          <option value="all">All types</option>
          {MEMORY_TYPES.map((type) => (
            <option key={type} value={type}>
              {MEMORY_TYPE_LABELS[type]}
            </option>
          ))}
        </SelectField>
        <SelectField
          id="memory-status-filter"
          label="Approval status"
          value={statusFilter}
          onChange={(value) => {
            setStatusFilter(value as MemoryApprovalStatus | "all");
            if (page !== 1) setPageParam(1);
          }}
        >
          <option value="all">All statuses</option>
          {Object.entries(APPROVAL_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <label className="flex items-end gap-2 pb-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={includeOutdated}
            onChange={(event) => {
              setIncludeOutdated(event.target.checked);
              if (page !== 1) setPageParam(1);
            }}
          />
          Include outdated / archived
        </label>
      </div>

      {query.isPending ? (
        <LoadingState label="Loading marketing memory…" />
      ) : query.isError ? (
        <ErrorState
          message={
            query.error instanceof OnboardingApiError
              ? query.error.message
              : "Could not load marketing memory."
          }
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : entries.length === 0 ? (
        hasFilters ? (
          <EmptyState
            title="No memories match these filters"
            description="Try a different search, type, or status — or include outdated entries."
          />
        ) : (
          <EmptyState
            title="No marketing memory yet"
            description="Save company facts, brand-voice rules, ICP insights, and decisions here (or ask Claude to remember something). Entries start unverified and gain weight only when approved with a source."
          />
        )
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-[var(--surface-border)] border border-[var(--surface-border)] bg-[var(--surface-card)]">
            {entries.map((entry) => (
              <li key={entry.id} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold">{entry.title}</h2>
                  <ApprovalBadge status={entry.approvalStatus} />
                  <span className="text-xs text-[var(--text-muted)]">
                    {MEMORY_TYPE_LABELS[entry.memoryType]}
                  </span>
                  {isOutdated(entry) ? (
                    <span className="text-xs font-medium text-[var(--text-muted)]">
                      {entry.archivedAt
                        ? "Archived"
                        : entry.supersededBy
                          ? "Superseded"
                          : "Expired"}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1.5 line-clamp-2 text-sm whitespace-pre-line">{entry.content}</p>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span>Confidence {String(Math.round(entry.confidence * 100))}%</span>
                  <span>Source: {entry.source ?? "Not recorded"}</span>
                  <span>Updated {formatDate(entry.updatedAt)}</span>
                  {entry.expirationAt ? (
                    <span>Expires {formatDate(entry.expirationAt)}</span>
                  ) : null}
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    className={smallButtonClass}
                    aria-label={`View memory ${entry.title}`}
                    onClick={() => {
                      setViewItem(entry);
                    }}
                  >
                    View
                  </Button>
                  {canWrite && entry.archivedAt === null ? (
                    <>
                      <Button
                        variant="ghost"
                        className={smallButtonClass}
                        aria-label={`Edit memory ${entry.title}`}
                        onClick={() => {
                          setEditor({ mode: "edit", entry });
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        className={smallButtonClass}
                        aria-label={`Supersede memory ${entry.title}`}
                        onClick={() => {
                          setEditor({ mode: "supersede", entry });
                        }}
                      >
                        Supersede…
                      </Button>
                    </>
                  ) : null}
                  {canWrite && entry.approvalStatus === "unverified" ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Approve memory ${entry.title}`}
                      onClick={() => {
                        setConfirmAction({ action: "approve", entry });
                      }}
                    >
                      Approve
                    </Button>
                  ) : null}
                  {canApprove &&
                  entry.approvalStatus !== "verified" &&
                  entry.approvalStatus !== "rejected" ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Verify memory ${entry.title}`}
                      onClick={() => {
                        setConfirmAction({ action: "verify", entry });
                      }}
                    >
                      Verify
                    </Button>
                  ) : null}
                  {canWrite && entry.approvalStatus !== "rejected" && entry.archivedAt === null ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Reject memory ${entry.title}`}
                      onClick={() => {
                        setConfirmAction({ action: "reject", entry });
                      }}
                    >
                      Reject
                    </Button>
                  ) : null}
                  {canWrite && entry.archivedAt === null ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Archive memory ${entry.title}`}
                      onClick={() => {
                        setConfirmAction({ action: "archive", entry });
                      }}
                    >
                      Archive
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            total={total}
            limit={MEMORY_PAGE_SIZE}
            offset={offset}
            label="Memory pagination"
            onOffsetChange={(nextOffset) => {
              setPageParam(Math.floor(nextOffset / MEMORY_PAGE_SIZE) + 1);
            }}
          />
        </div>
      )}

      {editor ? (
        <MemoryEditorDialog
          mode={editor.mode}
          entry={editor.entry}
          onClose={() => {
            setEditor(null);
          }}
        />
      ) : null}

      {viewItem ? (
        <ViewMemoryDialog
          entry={viewItem}
          canEdit={canWrite}
          onClose={() => {
            setViewItem(null);
          }}
          onEdit={(entry) => {
            setViewItem(null);
            setEditor({ mode: "edit", entry });
          }}
          onSupersede={(entry) => {
            setViewItem(null);
            setEditor({ mode: "supersede", entry });
          }}
        />
      ) : null}

      {confirmAction ? (
        <Modal
          open
          title={CONFIRM_COPY[confirmAction.action].title}
          onClose={() => {
            setConfirmAction(null);
          }}
          busy={transition.isPending}
          footer={
            <>
              <Button
                disabled={transition.isPending}
                onClick={() => {
                  setConfirmAction(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={transition.isPending}
                onClick={() => {
                  void runTransition();
                }}
              >
                {CONFIRM_COPY[confirmAction.action].confirm}
              </Button>
            </>
          }
        >
          <p className="text-sm text-[var(--text-muted)]">
            {CONFIRM_COPY[confirmAction.action].body}
          </p>
          <p className="mt-3 text-sm font-medium">{confirmAction.entry.title}</p>
        </Modal>
      ) : null}
    </div>
  );
}
