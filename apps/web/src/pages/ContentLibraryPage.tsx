import {
  CreateContentInputSchema,
  UpdateContentInputSchema,
  type ContentItem,
  type ContentPlatform,
  type ContentStatus,
  type ContentType,
} from "@outpost/shared";
import { useEffect, useState, type SubmitEvent } from "react";
import { useSearchParams } from "react-router";
import { type z } from "zod";
import { Button } from "../components/ui/Button.js";
import { SelectField, TextField, type FieldErrors } from "../components/ui/Field.js";
import { Modal } from "../components/ui/Modal.js";
import { Pagination } from "../components/ui/Pagination.js";
import { DetailList, DetailRow } from "../components/ui/Section.js";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/States.js";
import { useToast } from "../components/ui/toastContext.js";
import { issuesToFieldErrors, OnboardingApiError } from "../lib/contentApi.js";
import type { ContentListFilter, ContentTransition } from "../lib/contentApi.js";
import {
  useContentList,
  useContentTransition,
  useContentVersions,
  useCreateContent,
  useUpdateContent,
} from "../lib/useContent.js";
import { usePermissions } from "../lib/usePermissions.js";

const CONTENT_TYPES_LABELS: Record<ContentType, string> = {
  post: "Post",
  thread: "Thread",
  article: "Article",
  comment: "Comment",
  reply: "Reply",
};

const STATUS_LABELS: Record<ContentStatus, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  approved: "Approved",
  archived: "Archived",
};

const STATUS_BADGE_CLASSES: Record<ContentStatus, string> = {
  draft: "border-[var(--surface-border)] text-[var(--text-muted)]",
  pending_approval: "border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-300",
  approved: "border-emerald-300 text-emerald-700 dark:border-emerald-700 dark:text-emerald-300",
  archived: "border-[var(--surface-border)] text-[var(--text-muted)] line-through",
};

function formatDate(value: string | null): string {
  if (!value) return "Not approved";
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function StatusBadge({ status }: { status: ContentStatus }) {
  return (
    <span
      className={`inline-flex border px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASSES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

interface EditorValues {
  body: string;
  contentType: string;
  sourceConversationId: string;
  campaignReference: string;
}

function parseEditorPayload(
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

function ContentEditorDialog({
  platform,
  item,
  onClose,
}: {
  platform: ContentPlatform;
  item: ContentItem | null;
  onClose: () => void;
}) {
  const isCreate = item === null;
  const createMutation = useCreateContent();
  const updateMutation = useUpdateContent();
  const toast = useToast();
  const [values, setValues] = useState<EditorValues>({
    body: item?.body ?? "",
    contentType: item?.contentType ?? "post",
    sourceConversationId: item?.sourceConversationId ?? "",
    campaignReference: item?.campaignReference ?? "",
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const saving = createMutation.isPending || updateMutation.isPending;

  function set(field: keyof EditorValues) {
    return (value: string) => {
      setValues((prev) => ({ ...prev, [field]: value }));
      setErrors((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)),
      );
    };
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const rawPayload: Record<string, unknown> = {
      body: values.body,
      contentType: values.contentType,
      sourceConversationId: values.sourceConversationId,
      campaignReference: values.campaignReference,
    };
    const validation = isCreate
      ? parseEditorPayload(CreateContentInputSchema, { platform, ...rawPayload })
      : parseEditorPayload(UpdateContentInputSchema, rawPayload);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }
    setBanner(null);
    try {
      if (isCreate) {
        await createMutation.mutateAsync({ platform, ...rawPayload });
        toast.push("Draft created.");
      } else {
        await updateMutation.mutateAsync({ id: item.id, payload: rawPayload });
        toast.push("Changes saved.");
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

  return (
    <Modal
      open
      title={
        isCreate ? `New ${platform === "linkedin" ? "LinkedIn" : "X"} content` : "Edit content"
      }
      description="New content always starts as a draft. Nothing publishes automatically."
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
          <Button type="submit" form="content-editor-form" variant="primary" loading={saving}>
            {saving ? "Saving…" : isCreate ? "Create draft" : "Save changes"}
          </Button>
        </>
      }
    >
      <form
        id="content-editor-form"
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
        <TextField
          id="content-body"
          label="Content"
          required
          textarea
          rows={8}
          value={values.body}
          onChange={set("body")}
          error={errors.body}
        />
        <SelectField
          id="content-type"
          label="Content type"
          required
          value={values.contentType}
          onChange={set("contentType")}
          error={errors.contentType}
        >
          {Object.entries(CONTENT_TYPES_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField
          id="content-source"
          label="Source conversation ID (optional)"
          value={values.sourceConversationId}
          onChange={set("sourceConversationId")}
          error={errors.sourceConversationId}
          hint="Claude conversation this came from, if available."
        />
        <TextField
          id="content-campaign"
          label="Campaign or project reference (optional)"
          value={values.campaignReference}
          onChange={set("campaignReference")}
          error={errors.campaignReference}
        />
      </form>
    </Modal>
  );
}

function ViewContentDialog({
  item,
  canEdit,
  onClose,
  onEdit,
}: {
  item: ContentItem;
  canEdit: boolean;
  onClose: () => void;
  onEdit: (item: ContentItem) => void;
}) {
  const versionsQuery = useContentVersions(item.id);
  const versions = versionsQuery.data ?? [];

  return (
    <Modal
      open
      title={`${item.platform === "linkedin" ? "LinkedIn" : "X"} content`}
      description={`Version ${String(item.currentVersion)} · ${STATUS_LABELS[item.status]}`}
      onClose={onClose}
      footer={
        canEdit && item.status !== "archived" ? (
          <Button
            variant="primary"
            onClick={() => {
              onEdit(item);
            }}
          >
            Edit content
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-5">
        <p className="bg-[var(--surface-bg)] p-4 text-sm whitespace-pre-line">{item.body}</p>
        <DetailList>
          <DetailRow label="Status" value={STATUS_LABELS[item.status]} />
          <DetailRow label="Type" value={CONTENT_TYPES_LABELS[item.contentType]} />
          <DetailRow label="Created" value={formatDate(item.createdAt)} />
          <DetailRow label="Updated" value={formatDate(item.updatedAt)} />
          <DetailRow label="Approved" value={formatDate(item.approvedAt)} />
          <DetailRow label="Source conversation" value={item.sourceConversationId} />
          <DetailRow label="Campaign reference" value={item.campaignReference} />
        </DetailList>

        {item.status === "archived" ? (
          <p className="border border-[var(--surface-border)] bg-[var(--surface-bg)] px-3 py-2 text-xs text-[var(--text-muted)]">
            Archived content is retained read-only with its full version history and audit trail.
          </p>
        ) : null}

        <section aria-label="Version history">
          <h3 className="text-sm font-semibold tracking-tight">Version history</h3>
          {versionsQuery.isPending ? (
            <p className="mt-2 text-sm text-[var(--text-muted)]" role="status">
              Loading versions…
            </p>
          ) : versionsQuery.isError ? (
            <p className="mt-2 text-sm text-[var(--text-error)]" role="alert">
              Could not load version history.{" "}
              <button
                className="underline underline-offset-4"
                onClick={() => {
                  void versionsQuery.refetch();
                }}
              >
                Retry
              </button>
            </p>
          ) : (
            <ol className="mt-2 space-y-3">
              {versions.map((version) => (
                <li key={version.id} className="border border-[var(--surface-border)] p-3">
                  <p className="text-xs font-medium text-[var(--text-muted)]">
                    v{String(version.versionNumber)} · {STATUS_LABELS[version.status]} ·{" "}
                    {formatDate(version.createdAt)}
                    {version.changeNote ? ` · ${version.changeNote}` : ""}
                  </p>
                  <p className="mt-1.5 text-sm whitespace-pre-line">{version.body}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Modal>
  );
}

function ConfirmActionDialog({
  action,
  item,
  busy,
  onCancel,
  onConfirm,
}: {
  action: ContentTransition;
  item: ContentItem;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isApprove = action === "approve";
  return (
    <Modal
      open
      title={isApprove ? "Approve this content?" : "Archive this content?"}
      onClose={onCancel}
      busy={busy}
      footer={
        <>
          <Button
            disabled={busy}
            onClick={() => {
              onCancel();
            }}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              onConfirm();
            }}
          >
            {isApprove ? "Approve content" : "Archive content"}
          </Button>
        </>
      }
    >
      <p className="text-sm text-[var(--text-muted)]">
        {isApprove
          ? "Approval marks this exact text as approved in your library, with your name and the timestamp recorded. It does not publish anything."
          : "Archived content leaves the active library but its full version history is kept."}
      </p>
      <p className="mt-3 line-clamp-3 bg-[var(--surface-bg)] p-3 text-sm whitespace-pre-line">
        {item.body}
      </p>
    </Modal>
  );
}

function dateFilterValue(value: string, endOfDay: boolean): string | undefined {
  if (value === "") return undefined;
  const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
  return new Date(`${value}${suffix}`).toISOString();
}

const CONTENT_PAGE_SIZE = 20;

function parsePageParam(raw: string | null): number {
  const num = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

export function ContentLibraryPage({ platform }: { platform: ContentPlatform }) {
  const isLinkedIn = platform === "linkedin";
  const title = isLinkedIn ? "LinkedIn content" : "X content";
  const toast = useToast();
  const { canWrite, canApprove, isViewer } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const page = parsePageParam(searchParams.get("page"));
  const offset = (page - 1) * CONTENT_PAGE_SIZE;

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ContentStatus | "all">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ContentItem | null>(null);
  const [viewItem, setViewItem] = useState<ContentItem | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    action: "approve" | "archive";
    item: ContentItem;
  } | null>(null);
  const transition = useContentTransition();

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

  const fromIso = dateFilterValue(fromDate, false);
  const toIso = dateFilterValue(toDate, true);
  const filter: ContentListFilter = {
    platform,
    limit: CONTENT_PAGE_SIZE,
    offset,
    ...(statusFilter === "all" ? {} : { status: statusFilter }),
    ...(debouncedSearch !== "" ? { q: debouncedSearch } : {}),
    ...(fromIso !== undefined ? { from: fromIso } : {}),
    ...(toIso !== undefined ? { to: toIso } : {}),
  };
  const query = useContentList(filter);
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? items.length;
  const hasFilters =
    debouncedSearch !== "" || statusFilter !== "all" || fromDate !== "" || toDate !== "";

  async function runConfirmedTransition(): Promise<void> {
    if (!confirmAction) return;
    try {
      await transition.mutateAsync({
        id: confirmAction.item.id,
        action: confirmAction.action,
      });
      toast.push(confirmAction.action === "approve" ? "Content approved." : "Content archived.");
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

  async function submitItem(item: ContentItem): Promise<void> {
    try {
      await transition.mutateAsync({ id: item.id, action: "submit" });
      toast.push("Submitted for approval.");
    } catch (error) {
      toast.push(
        error instanceof OnboardingApiError ? error.message : "Could not submit for approval.",
        "error",
      );
    }
  }

  const smallButtonClass = "px-2 py-1";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
            {isLinkedIn
              ? "Posts and articles saved through Claude Desktop. Only explicitly approved items belong to the approved library — nothing publishes automatically."
              : "Posts and threads saved through Claude Desktop. Only explicitly approved items belong to the approved library — nothing publishes automatically."}
          </p>
        </div>
        {canWrite ? (
          <Button
            variant="primary"
            onClick={() => {
              setEditingItem(null);
              setEditorOpen(true);
            }}
          >
            New content
          </Button>
        ) : null}
      </header>

      {isViewer ? (
        <p className="border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2.5 text-sm text-[var(--text-muted)]">
          Signed in with view-only workspace access. Content creation, editing, submission, and
          approval controls are disabled.
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextField
          id="content-search"
          label="Search content"
          type="search"
          value={searchInput}
          placeholder={isLinkedIn ? "Search LinkedIn content…" : "Search X content…"}
          onChange={(value) => {
            setSearchInput(value);
            if (page !== 1) setPageParam(1);
          }}
        />
        <SelectField
          id="content-status-filter"
          label="Status"
          value={statusFilter}
          onChange={(value) => {
            setStatusFilter(value as ContentStatus | "all");
            if (page !== 1) setPageParam(1);
          }}
        >
          <option value="all">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField
          id="content-from-date"
          label="Created from"
          type="date"
          value={fromDate}
          onChange={(value) => {
            setFromDate(value);
            if (page !== 1) setPageParam(1);
          }}
        />
        <TextField
          id="content-to-date"
          label="Created to"
          type="date"
          value={toDate}
          onChange={(value) => {
            setToDate(value);
            if (page !== 1) setPageParam(1);
          }}
        />
      </div>

      {query.isPending ? (
        <LoadingState label={`Loading ${title.toLowerCase()}…`} />
      ) : query.isError ? (
        <ErrorState
          message={
            query.error instanceof OnboardingApiError
              ? query.error.message
              : `Could not load ${title.toLowerCase()}.`
          }
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : items.length === 0 ? (
        hasFilters ? (
          <EmptyState
            title="No content matches these filters"
            description="Try a different search term, status, or date range."
          />
        ) : (
          <EmptyState
            title={`No ${isLinkedIn ? "LinkedIn" : "X"} content yet`}
            description="Content proposed through Claude Desktop will appear here as drafts. Create one manually to get started — it starts as a draft and is never approved automatically."
          />
        )
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-[var(--surface-border)] border border-[var(--surface-border)] bg-[var(--surface-card)]">
            {items.map((item) => (
              <li key={item.id} className="p-4 sm:p-5">
                <p className="line-clamp-3 text-sm whitespace-pre-line">{item.body}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                  <StatusBadge status={item.status} />
                  <span>{CONTENT_TYPES_LABELS[item.contentType]}</span>
                  <span>Created {formatDate(item.createdAt)}</span>
                  <span>
                    {item.status === "approved" || item.approvedAt
                      ? `Approved ${formatDate(item.approvedAt)}`
                      : "Not approved"}
                  </span>
                  <span>v{String(item.currentVersion)}</span>
                  {item.campaignReference ? <span>{item.campaignReference}</span> : null}
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    className={smallButtonClass}
                    aria-label={`View content ${item.id}`}
                    onClick={() => {
                      setViewItem(item);
                    }}
                  >
                    View
                  </Button>
                  {canWrite && item.status !== "archived" ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Edit content ${item.id}`}
                      onClick={() => {
                        setEditingItem(item);
                        setEditorOpen(true);
                      }}
                    >
                      Edit
                    </Button>
                  ) : null}
                  {canWrite && item.status === "draft" ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Submit content ${item.id} for approval`}
                      disabled={transition.isPending}
                      onClick={() => {
                        void submitItem(item);
                      }}
                    >
                      Submit for approval
                    </Button>
                  ) : null}
                  {canApprove && item.status === "pending_approval" ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Approve content ${item.id}`}
                      onClick={() => {
                        setConfirmAction({ action: "approve", item });
                      }}
                    >
                      Approve
                    </Button>
                  ) : null}
                  {canWrite && item.status !== "archived" ? (
                    <Button
                      variant="ghost"
                      className={smallButtonClass}
                      aria-label={`Archive content ${item.id}`}
                      onClick={() => {
                        setConfirmAction({ action: "archive", item });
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
            limit={CONTENT_PAGE_SIZE}
            offset={offset}
            label="Content pagination"
            onOffsetChange={(nextOffset) => {
              setPageParam(Math.floor(nextOffset / CONTENT_PAGE_SIZE) + 1);
            }}
          />
        </div>
      )}

      {editorOpen ? (
        <ContentEditorDialog
          platform={platform}
          item={editingItem}
          onClose={() => {
            setEditorOpen(false);
            setEditingItem(null);
          }}
        />
      ) : null}

      {viewItem ? (
        <ViewContentDialog
          item={viewItem}
          canEdit={canWrite}
          onClose={() => {
            setViewItem(null);
          }}
          onEdit={(item) => {
            setViewItem(null);
            setEditingItem(item);
            setEditorOpen(true);
          }}
        />
      ) : null}

      {confirmAction ? (
        <ConfirmActionDialog
          action={confirmAction.action}
          item={confirmAction.item}
          busy={transition.isPending}
          onCancel={() => {
            setConfirmAction(null);
          }}
          onConfirm={() => {
            void runConfirmedTransition();
          }}
        />
      ) : null}
    </div>
  );
}
