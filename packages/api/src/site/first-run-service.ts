import type { AdminAccountSetupResult } from "../admin-auth/admin-auth-types.js";
import type { SiteService } from "./site-service.js";

export interface FirstRunOptions {
  version: string;
  isRelease: boolean;
  publicBaseUrl: string;
  llmProvider: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  adminAccount?: AdminAccountSetupResult;
  usingDefaultCredentials?: boolean;
}

export interface FirstRunResult {
  siteToken: string;
  ollamaReachable?: boolean;
}

export async function runFirstRunSetup(siteService: SiteService, options: FirstRunOptions): Promise<FirstRunResult> {
  const siteToken = siteService.ensureSiteToken();
  const ollamaReachable =
    options.llmProvider === "ollama" ? await checkOllama(options.ollamaBaseUrl ?? "http://localhost:11434") : undefined;

  logStartupInstructions({
    ...options,
    siteToken,
    ollamaReachable,
  });

  return { siteToken, ollamaReachable };
}

/** For people: a build from source can differ from the release that has the same number, so it says what it is. */
export function versionLabel({ version, isRelease }: { version: string; isRelease: boolean }): string {
  return isRelease ? version : `${version} (built from source)`;
}

async function checkOllama(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/tags`, { signal: AbortSignal.timeout(2_000) });
    return response.ok;
  } catch {
    return false;
  }
}

function logStartupInstructions(options: FirstRunOptions & { siteToken: string; ollamaReachable?: boolean }): void {
  const adminUrl = `${options.publicBaseUrl}/admin`;
  const demoUrl = `${options.publicBaseUrl}/demo`;
  const embedCode = `<script src="${options.publicBaseUrl}/api/widget.js" data-token="${options.siteToken}" defer></script>`;

  console.log("");
  console.log(`Janua ${versionLabel(options)} is ready.`);
  console.log(`Admin: ${adminUrl}`);
  console.log(`Demo chat: ${demoUrl}`);
  if (options.adminAccount) {
    console.log(`Admin password source: ${options.adminAccount.source}`);
  }
  console.log(`Site token: ${options.siteToken}`);
  console.log(`Embed snippet: ${embedCode}`);
  if (options.llmProvider === "ollama") {
    console.log(
      options.ollamaReachable
        ? `Ollama reachable at ${options.ollamaBaseUrl}; model=${options.ollamaModel}`
        : `Ollama is not reachable at ${options.ollamaBaseUrl}. Start it and pull ${options.ollamaModel}.`,
    );
  }
  if (options.usingDefaultCredentials) {
    console.log("");
    console.log("WARNING: The Admin password or API key is the default one, which everyone knows.");
    console.log("Set JANUA_ADMIN_PASSWORD, and JANUA_ADMIN_API_KEY if you use one, before others can reach Janua.");
  }
  console.log("");
}
