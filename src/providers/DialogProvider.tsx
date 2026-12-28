"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import {
  ModalShell,
  OVERLAY_EXIT_DURATION_MS,
  OVERLAY_TOAST_Z_INDEX,
} from "@/components/ui/overlays";

export type ToastType = "success" | "error" | "info" | "warning";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  title: string;
  description?: string;
  type?: ToastType;
  duration?: number;
  action?: ToastAction;
}

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: "primary" | "danger";
}

interface DialogContextType {
  toast: (options: ToastOptions) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const DialogContext = createContext<DialogContextType | undefined>(undefined);

export function useDialog() {
  const context = useContext(DialogContext);
  if (!context) {
    throw new Error("useDialog must be used within a DialogProvider");
  }
  return context;
}

interface ToastItem extends ToastOptions {
  id: string;
  exiting: boolean;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    options: ConfirmOptions | null;
    resolve: (value: boolean) => void;
  }>({
    isOpen: false,
    options: null,
    resolve: () => {},
  });

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, exiting: true } : t))
    );
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, OVERLAY_EXIT_DURATION_MS);
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      // Suppress routine success & info toasts unless they carry an explicit recovery action (e.g. Undo)
      if (options.type !== "error" && options.type !== "warning" && !options.action) {
        return;
      }

      const id = Math.random().toString(36).substring(2, 9);
      setToasts((prev) => [...prev, { ...options, id, exiting: false }]);

      window.setTimeout(() => {
        dismissToast(id);
      }, options.duration || 5000);
    },
    [dismissToast]
  );

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({
        isOpen: true,
        options,
        resolve,
      });
    });
  }, []);

  const handleConfirmClose = useCallback(
    (value: boolean) => {
      confirmState.resolve(value);
      setConfirmState((prev) => ({ ...prev, isOpen: false }));
    },
    [confirmState]
  );

  const dialogContextValue = useMemo(
    () => ({ toast, confirm }),
    [toast, confirm]
  );

  return (
    <DialogContext.Provider value={dialogContextValue}>
      {children}

      {toasts.length > 0 && (
        <div
          className={`fixed top-4 right-4 ${OVERLAY_TOAST_Z_INDEX} flex flex-col gap-3 pointer-events-none`}
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-3 p-4 bg-[#252728] rounded-2xl border border-[#3A3B3C] min-w-[300px] max-w-[400px] ${
                t.exiting ? "crm-toast-exit" : "crm-toast-enter"
              }`}
            >
              <div className="shrink-0 mt-0.5">
                {t.type === "success" && (
                  <CheckCircle2 className="w-5 h-5 text-[#C7F33C]" />
                )}
                {t.type === "error" && (
                  <XCircle className="w-5 h-5 text-rose-400" />
                )}
                {t.type === "warning" && (
                  <AlertCircle className="w-5 h-5 text-amber-400" />
                )}
                {(!t.type || t.type === "info") && (
                  <Info className="w-5 h-5 text-sky-400" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="text-xs font-semibold text-slate-100">
                  {t.title}
                </h4>
                {t.description && (
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    {t.description}
                  </p>
                )}
                {t.action && (
                  <button
                    type="button"
                    onClick={() => {
                      const fn = t.action?.onClick;
                      dismissToast(t.id);
                      fn?.();
                    }}
                    className="mt-2 h-7 px-2.5 rounded-lg bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-xs font-semibold text-[#C7F33C] transition-colors cursor-pointer"
                  >
                    {t.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="shrink-0 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer p-1"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      <ModalShell
        isOpen={confirmState.isOpen}
        onClose={() => handleConfirmClose(false)}
        size="compact"
        layer="confirm"
        hideHeader
        ariaLabel={confirmState.options?.title || "Confirm action"}
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-start gap-4">
            <div
              className={`p-3 rounded-2xl border shrink-0 ${
                confirmState.options?.variant === "danger"
                  ? "bg-rose-500/10 text-rose-400 border-rose-500/20"
                  : "bg-[#C7F33C]/10 text-[#C7F33C] border-[#C7F33C]/20"
              }`}
            >
              {confirmState.options?.variant === "danger" ? (
                <AlertCircle className="w-6 h-6" />
              ) : (
                <Info className="w-6 h-6" />
              )}
            </div>
            <div className="pt-0.5 min-w-0">
              <h3 className="text-base font-bold text-slate-100 leading-snug mb-1.5">
                {confirmState.options?.title}
              </h3>
              {confirmState.options?.description && (
                <p className="text-slate-400 text-xs leading-relaxed">
                  {confirmState.options.description}
                </p>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => handleConfirmClose(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-300 bg-[#3A3B3C] hover:bg-[#4E4F50] hover:text-white rounded-xl transition-colors cursor-pointer"
            >
              {confirmState.options?.cancelText || "Cancel"}
            </button>
            <button
              type="button"
              onClick={() => handleConfirmClose(true)}
              className={`px-4 py-2 text-xs font-bold rounded-xl transition-colors cursor-pointer ${
                confirmState.options?.variant === "danger"
                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                  : "bg-[#C7F33C] hover:bg-[#b5dc35] text-black"
              }`}
            >
              {confirmState.options?.confirmText || "Confirm"}
            </button>
          </div>
        </div>
      </ModalShell>
    </DialogContext.Provider>
  );
}
