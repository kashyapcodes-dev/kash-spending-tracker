import { readInstanceConfig } from "@/server/health";

export const dynamic = "force-dynamic";

// Public: signup mode, whether email is configured, whether signup is open, version. No secrets.
export async function GET() {
  return Response.json(await readInstanceConfig());
}
