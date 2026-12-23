import { useMutation } from "@tanstack/react-query";
import { adminLogin } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";

/** Signs in. The query client then starts the session, see `lib/query-client.ts`. */
export function useLogin() {
  const showToast = useToast();
  return useMutation({
    mutationFn: (password: string) => adminLogin({ body: { password } }),
    meta: { isSignIn: true },
    onSuccess: () => showToast("Signed in"),
  });
}
