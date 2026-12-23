import { useContext } from "react";
import { ErrorMessage } from "../error-message.js";
import { ErrorMessageContext } from "./error-message-context.js";

/** Shows why the last request failed, or nothing. */
export function ErrorBar() {
  const message = useContext(ErrorMessageContext);
  return message ? <ErrorMessage message={message} /> : null;
}
