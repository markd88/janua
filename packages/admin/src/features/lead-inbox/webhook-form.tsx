import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ErrorMessage } from "../../components/error-message.js";
import { FieldError } from "../../components/field-error.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { z } from "../../lib/zod.js";
import { useSaveLeadNotifications } from "./use-save-lead-notifications.js";

const GUIDE_ADDRESS = "https://github.com/markd88/janua/blob/main/docs/using-janua.md#get-told-about-new-leads";

const webhookSchema = z.object({ webhookUrl: z.string().trim().min(1, "Enter the address") });

/** Sets or replaces the address for leads. The field never shows the one in use, which the server does not tell. */
export function WebhookForm({ hasWebhook, onSaved }: { hasWebhook: boolean; onSaved: () => void }) {
  const [isSaved, setIsSaved] = useState(false);
  const { register, handleSubmit, reset, formState } = useForm<z.infer<typeof webhookSchema>>({
    resolver: zodResolver(webhookSchema),
    defaultValues: { webhookUrl: "" },
  });
  const { save, isPending, error, reset: forgetError } = useSaveLeadNotifications();
  // Any other failure is not about what is in the field.
  const isRefused = error?.status === 400;
  const fieldMessage = formState.errors.webhookUrl?.message ?? (isRefused ? error.message : undefined);

  function saveAddress({ webhookUrl }: { webhookUrl: string }): void {
    save(webhookUrl, () => {
      reset();
      setIsSaved(true);
      onSaved();
    });
  }

  return (
    <form className="grid gap-4" noValidate onSubmit={handleSubmit(saveAddress)}>
      <div className="grid gap-2">
        <Label htmlFor="webhook-address">Webhook address</Label>
        <Input
          id="webhook-address"
          autoComplete="off"
          spellCheck={false}
          required
          aria-invalid={fieldMessage !== undefined}
          aria-describedby="webhook-address-error webhook-address-help"
          {...register("webhookUrl", {
            onChange: () => {
              if (isRefused) forgetError();
            },
          })}
        />
        <FieldError id="webhook-address-error" message={fieldMessage} />
        <p id="webhook-address-help" className="text-sm text-muted-foreground">
          {hasWebhook ? (
            "Paste a new address to replace the one in use."
          ) : (
            <>
              Paste the webhook address from Slack, Discord or another service.{" "}
              <a
                className="underline underline-offset-3 hover:text-foreground"
                href={GUIDE_ADDRESS}
                target="_blank"
                rel="noreferrer"
              >
                How to get one
              </a>
            </>
          )}
        </p>
      </div>
      {error && !fieldMessage ? <ErrorMessage message={error.message} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={isPending}>
          Save address
        </Button>
        {/* A new address can look the same as the old one, so the rest of the dialog may not change. */}
        <p aria-live="polite">{isSaved && hasWebhook && !formState.isDirty ? "Address saved." : null}</p>
      </div>
    </form>
  );
}
