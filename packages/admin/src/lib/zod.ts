import { z } from "zod";

// Zod speeds itself up by generating code, which the server's Content-Security-Policy forbids: even checking whether it
// can is reported in the browser console. This has to run before any schema is created.
z.config({ jitless: true });

/** Zod, set up for the browser. Import it from here, not from `zod`. */
export { z };
