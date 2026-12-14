import type { ReactNode } from "react";

export const inputClass =
  "mt-1 w-full border px-3 py-2 font-sans text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]";
export const inputOk = "border-[var(--surface-border)] bg-[var(--surface-bg)]";
export const inputErr = "border-red-500 bg-[var(--surface-bg)]";

export type FieldErrors = Record<string, string>;

export function FieldError({ id, message }: { id: string; message?: string | undefined }) {
  if (!message) return null;
  return (
    <span id={id} className="mt-1 block text-xs font-medium text-[var(--text-error)]" role="alert">
      {message}
    </span>
  );
}

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  hint?: string | undefined;
  required?: boolean;
  type?: string;
  textarea?: boolean;
  rows?: number;
  placeholder?: string;
}

export function TextField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  required = false,
  type = "text",
  textarea = false,
  rows = 3,
  placeholder,
}: TextFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");
  const common = {
    id,
    value,
    onChange: (e: { target: { value: string } }) => {
      onChange(e.target.value);
    },
    placeholder,
    required,
    "aria-invalid": error ? true : undefined,
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    className: `${inputClass} ${error ? inputErr : inputOk}`,
  };
  return (
    <label
      className="block font-mono text-xs font-medium tracking-[0.08em] text-[var(--text-muted)] uppercase"
      htmlFor={id}
    >
      {label}
      {required ? <span aria-hidden="true"> *</span> : null}
      {textarea ? <textarea {...common} rows={rows} /> : <input {...common} type={type} />}
      {hint ? (
        <span id={hintId} className="mt-1 block text-xs font-normal text-[var(--text-muted)]">
          {hint}
        </span>
      ) : null}
      <FieldError id={errorId} message={error} />
    </label>
  );
}

function listHasItem(value: string, item: string): boolean {
  const target = item.trim().toLowerCase();
  return value.split(/[\n,]/).some((line) => line.trim().toLowerCase() === target);
}

function appendListItem(value: string, item: string): string {
  if (!value.trim()) return item;
  return value.endsWith("\n") ? `${value}${item}` : `${value}\n${item}`;
}

export function ListField({
  hint = "One per line, or separated by commas.",
  suggestions,
  ...props
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  hint?: string | undefined;
  required?: boolean;
  /** Quick-add chips rendered below the textarea; clicking appends the item. */
  suggestions?: readonly string[] | undefined;
}) {
  return (
    <>
      <TextField {...props} textarea rows={3} hint={hint} />
      {suggestions && suggestions.length > 0 ? (
        <div className="-mt-3 flex flex-wrap gap-1.5">
          {suggestions.map((suggestion) => {
            const added = listHasItem(props.value, suggestion);
            return (
              <button
                key={suggestion}
                type="button"
                disabled={added}
                onClick={() => {
                  props.onChange(appendListItem(props.value, suggestion));
                }}
                className="border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2 py-1 font-mono text-xs text-[var(--text-primary)] hover:border-[var(--accent-pink)] disabled:opacity-60"
              >
                {added ? `✓ ${suggestion}` : suggestion}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

export function SelectField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  required = false,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  hint?: string | undefined;
  required?: boolean;
  children: ReactNode;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");
  return (
    <label
      className="block font-mono text-xs font-medium tracking-[0.08em] text-[var(--text-muted)] uppercase"
      htmlFor={id}
    >
      {label}
      {required ? <span aria-hidden="true"> *</span> : null}
      <select
        id={id}
        className={`${inputClass} ${error ? inputErr : inputOk}`}
        value={value}
        required={required}
        aria-invalid={error ? true : undefined}
        {...(describedBy ? { "aria-describedby": describedBy } : {})}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      >
        {children}
      </select>
      {hint ? (
        <span id={hintId} className="mt-1 block text-xs font-normal text-[var(--text-muted)]">
          {hint}
        </span>
      ) : null}
      <FieldError id={errorId} message={error} />
    </label>
  );
}
