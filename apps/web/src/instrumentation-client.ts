/** Runs in the browser before the app starts. */
import { z } from "zod";

// zod otherwise tries `new Function` to see whether it may compile parsers. The security policy
// refuses eval, and the refused attempt is reported as a violation on every page.
z.config({ jitless: true });
