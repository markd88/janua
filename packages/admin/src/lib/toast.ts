import { createContext, useContext } from "react";

export type ShowToast = (message: string) => void;

/** Provided by `AppProviders`. */
export const ToastContext = createContext<ShowToast | null>(null);

/** Returns a function that shows a message for 2 seconds. The function stays the same between renders. */
export function useToast(): ShowToast {
  const showToast = useContext(ToastContext);
  if (!showToast) throw new Error("useToast needs AppProviders around it");
  return showToast;
}
