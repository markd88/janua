import { useMutation, useQueryClient } from "@tanstack/react-query";
import { adminLogin } from "../../lib/api.js";
import { sessionQueryKey, type Session } from "../../lib/session.js";
import { useToast } from "../../lib/toast.js";

export function useLogin() {
  const queryClient = useQueryClient();
  const showToast = useToast();
  return useMutation({
    mutationFn: (password: string) => adminLogin({ body: { password } }),
    meta: { isSignIn: true },
    onSuccess: () => {
      queryClient.setQueryData<Session>(sessionQueryKey, "signed-in");
      showToast("Signed in");
    },
  });
}
