import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { ErrorBar } from "../../components/app-shell/error-bar.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { z } from "../../lib/zod.js";
import { useLogin } from "./use-login.js";

const loginSchema = z.object({ password: z.string().min(1) });

export function AdminLoginPage() {
  const login = useLogin();
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { password: "" },
  });

  return (
    <main className="grid min-h-screen place-items-center p-6">
      <form
        noValidate
        onSubmit={handleSubmit(({ password }) => login.mutate(password))}
        className="grid w-full max-w-105 gap-4.5 rounded-[28px] border border-border bg-card p-8.5 shadow-card"
      >
        <h1 className="text-[42px] leading-tight font-bold tracking-tighter">Janua Admin</h1>
        <p className="text-muted-foreground">
          Enter your Admin password. The default is <code>admin-key</code>.
        </p>
        <p className="text-muted-foreground">
          For production, set a stronger password in <code>config/agent-config.json</code> under{" "}
          <code>admin.password</code>.
        </p>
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
    </main>
  );
}
