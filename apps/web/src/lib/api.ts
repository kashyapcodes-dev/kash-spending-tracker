import { createApiClient } from "@kash/api-client";
import { trackedFetch } from "@/lib/pwa";

/** Browser-side API client. Same-origin, cookie session. */
export const api = createApiClient({ fetch: trackedFetch });
