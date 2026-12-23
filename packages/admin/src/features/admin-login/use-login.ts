import { useMutation } from "@tanstack/react-query";
import { adminLogin } from "../../lib/api.js";
import { unreadableResponseError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";

/** Signs in. The query client then starts the session, see `lib/query-client.ts`. */
export function useLogin() {
  const showToast = useToast();
  return useMutation({
    mutationFn: async (password: string) => {
      const { authenticated } = await adminLogin({ body: { password } });
      if (authenticated !== true) throw unreadableResponseError();
    },
    meta: { isSignIn: true },
    onSuccess: () => showToast("Signed in"),
  });
}
