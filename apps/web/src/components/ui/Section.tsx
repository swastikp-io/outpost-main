import type { ReactNode } from "react";
import { SectionEyebrow } from "./SectionEyebrow.js";

export function SectionCard({
  title,
  description,
  action,
  eyebrow,
  id,
  children,
}: {
  title: string;
  description?: string | undefined;
  action?: ReactNode;
  eyebrow?: string | undefined;
  id?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section
      {...(id ? { id } : {})}
      className="scroll-mt-24 border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {eyebrow ? <SectionEyebrow label={eyebrow} className="mb-2" /> : null}
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-sm text-[var(--text-muted)]">{description}</p>
          ) : null}
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="grid gap-0.5 sm:grid-cols-[180px_1fr] sm:gap-3">
      <dt className="text-sm font-medium text-[var(--text-muted)]">{label}</dt>
      <dd className="text-sm whitespace-pre-line">
        {empty ? <span className="text-[var(--text-muted)]">Not provided</span> : value}
      </dd>
    </div>
  );
}

export function DetailList({ children }: { children: ReactNode }) {
  return <dl className="space-y-2.5">{children}</dl>;
}

export function DetailListRow({ label, values }: { label: string; values: string[] | undefined }) {
  return (
    <DetailRow
      label={label}
      value={
        values && values.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-5">
            {values.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null
      }
    />
  );
}

export function DetailLinkRow({ label, url }: { label: string; url: string | undefined }) {
  return (
    <DetailRow
      label={label}
      value={
        url ? (
          <a
            className="break-all font-medium text-[var(--accent-color)] underline-offset-4 hover:underline"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {url}
          </a>
        ) : null
      }
    />
  );
}
