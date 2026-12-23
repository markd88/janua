import { LoginFrame } from "./login-frame.js";

/** Shown until it is known whether there is a session. */
export function CheckingSessionPage() {
  return (
    <LoginFrame>
      <p className="text-muted-foreground">Checking your session...</p>
    </LoginFrame>
  );
}
