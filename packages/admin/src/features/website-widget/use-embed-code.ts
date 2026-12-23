import { useQuery } from "@tanstack/react-query";
import { getSiteSettings } from "../../lib/api.js";
import { unreadableResponseError } from "../../lib/api-error.js";

/** The script tag that adds the widget to a website. */
export function useEmbedCode() {
  return useQuery({ queryKey: ["embed-code"], queryFn: fetchEmbedCode });
}

async function fetchEmbedCode(): Promise<string> {
  const { site } = await getSiteSettings();
  // The types only say what the server should send.
  if (typeof site?.embedCode !== "string") throw unreadableResponseError();
  return site.embedCode;
}
