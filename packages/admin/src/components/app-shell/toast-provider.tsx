import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ToastContext } from "../../lib/toast.js";

const TOAST_DURATION_MS = 2_000;

export function ToastProvider({ children }: { children: ReactNode }) {
  // An object, so that showing the same message again starts a new 2 seconds.
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const showToast = useCallback((message: string) => setToast({ message }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext value={showToast}>
      {children}
      {toast ? (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-50 rounded-[10px] bg-foreground px-4 py-3 text-white shadow-card"
        >
          {toast.message}
        </div>
      ) : null}
    </ToastContext>
  );
}
