/**
 * The environment variables that the crawl thread keeps: those that Node.js itself reads again in each thread, for its
 * options and for HTTPS certificates. The thread works on what strangers send, so it gets no other, such as an API key.
 */
const THREAD_VARIABLES = ["NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "NODE_USE_SYSTEM_CA", "NODE_TLS_REJECT_UNAUTHORIZED"];

/** What the server passes to a new thread. */
export function threadEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => THREAD_VARIABLES.includes(name)));
}

/**
 * Call it in the thread, before anything else. A thread inherits the options of the server, and with `--env-file` it
 * loads that file again, whatever environment it was given.
 */
export function dropOtherVariables(): void {
  for (const name of Object.keys(process.env)) {
    if (!THREAD_VARIABLES.includes(name)) delete process.env[name];
  }
}
