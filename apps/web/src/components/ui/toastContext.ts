import { createContext, useContext } from "react";

export type ToastKind = "success" | "error";

export interface ToastContextValue {
  push: (message: string, kind?: ToastKind) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

/** Safe to call outside a provider (no-op), so isolated components/tests stay simple. */
export function useToast(): ToastContextValue {
  return useContext(ToastContext) ?? { push: () => undefined };
}
