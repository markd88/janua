import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { ErrorBar } from "../../components/app-shell/error-bar.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { z } from "../../lib/zod.js";
import { LoginFrame } from "./login-frame.js";
import { useLogin } from "./use-login.js";

const loginSchema = z.object({ password: z.string().min(1) });

export function AdminLoginPage() {
  const login = useLogin();
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { password: "" },
  });

  return (
    <LoginFrame>
      <form noValidate onSubmit={handleSubmit(({ password }) => login.mutate(password))} className="grid gap-4.5">
        <p className="text-muted-foreground">
          Enter the Admin password, which is set with <code>JANUA_ADMIN_PASSWORD</code> or in{" "}
          <code>config/agent-config.json</code>.
        </p>
        <p className="text-muted-foreground">First time here? The README has the default password.</p>
        <ErrorBar />
        <div className="grid gap-2">
          <Label htmlFor="admin-password">Admin password</Label>
          <Input
            id="admin-password"
            type="password"
            autoFocus
            autoComplete="current-password"
            aria-invalid={formState.errors.password ? true : undefined}
            {...register("password")}
          />
        </div>
        <Button type="submit" disabled={login.isPending}>
          Sign in
        </Button>
      </form>
    </LoginFrame>
  );
}
