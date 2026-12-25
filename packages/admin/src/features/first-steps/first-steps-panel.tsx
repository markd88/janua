import { useId } from "react";
import { Button } from "../../components/ui/button.js";
import { focusHeadingOnRemoval } from "../../lib/focus-heading.js";
import { useSetupStatus } from "../../lib/use-setup-status.js";
import { FirstStep } from "./first-step.js";
import { useHideFirstSteps } from "./use-hide-first-steps.js";

// In one piece where there is room: a line that ends in `up` looks like the whole command.
const restart = <code className="sm:whitespace-nowrap">docker compose up -d</code>;

const GUIDE_ADDRESS = "https://github.com/markd88/janua/blob/main/docs/going-live.md";

/**
 * What is still to do on a new installation. The server says what is done: nothing is ticked by hand. There is no panel
 * once the required steps are done or the merchant has hidden it, and none while that is not known.
 */
export function FirstStepsPanel() {
  const { data: status } = useSetupStatus();
  const { hide, isHiding } = useHideFirstSteps();
  const headingId = useId();
  if (!status || status.isDismissed) return null;

  const required = [
    !status.usesDefaultCredentials,
    status.hasOwnBusinessInfo,
    status.hasOwnKnowledge,
    status.hasLead,
    status.widgetOrigin !== null,
  ];
  const doneCount = required.filter(Boolean).length;
  if (doneCount === required.length) return null;

  return (
    <section
      ref={focusHeadingOnRemoval}
      aria-labelledby={headingId}
      className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-border bg-muted/50 p-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={headingId} className="text-base font-semibold tracking-tight">
          First steps
        </h2>
        <span aria-live="polite" className="text-muted-foreground">
          {doneCount} of {required.length} done
        </span>
        {/* `disabled` would take the focus off the button before the panel goes. */}
        <Button variant="ghost" size="sm" className="ml-auto" aria-disabled={isHiding} onClick={hide}>
          Hide these steps
        </Button>
      </div>
      {/* With the role, because Safari does not treat a list without numbers or bullets as one. */}
      <ol role="list" className="grid grid-cols-1 gap-x-8 gap-y-3 min-[1000px]:grid-cols-2">
        <FirstStep title="Set your own password" isDone={!status.usesDefaultCredentials} href={GUIDE_ADDRESS}>
          Everyone knows the default one. On the server, set <code>JANUA_ADMIN_PASSWORD</code> in <code>.env</code>. If{" "}
          <code>JANUA_ADMIN_API_KEY</code> is <code>admin-key</code>, replace or remove it too. Then run {restart}. You
          then have to sign in again.
        </FirstStep>
        <FirstStep title="Fill in your business basics" isDone={status.hasOwnBusinessInfo} page="/knowledge">
          Replace every detail of the demo business, or empty the field. Until then, visitors get its phone number and
          services as yours.
        </FirstStep>
        <FirstStep title="Add what the assistant should know" isDone={status.hasOwnKnowledge} page="/knowledge">
          Add your website, a text or an FAQ.
        </FirstStep>
        <FirstStep title="Send yourself a test lead" isDone={status.hasLead} href="/demo">
          {/* "contact me" is one of the default trigger words, so the form comes whatever the model makes of it. */}
          Open the demo page, write "Please contact me" and send the form.
        </FirstStep>
        <FirstStep
          title="Put the widget on your website"
          isDone={status.widgetOrigin !== null}
          page="/site"
          result={`Seen on ${status.widgetOrigin}`}
        >
          Copy the code into your website.
          {status.allowedOrigins.includes("*") ? null : (
            <>
              {" "}
              Janua only answers on these addresses: {status.allowedOrigins.join(", ")}. To add one, set{" "}
              <code>JANUA_ALLOWED_ORIGINS</code> in <code>.env</code> and run {restart}.
            </>
          )}
        </FirstStep>
        <FirstStep title="Get told about new leads" isDone={status.hasNotifications} isOptional>
          Click <strong className="font-medium">Notifications</strong> below.
        </FirstStep>
      </ol>
    </section>
  );
}
