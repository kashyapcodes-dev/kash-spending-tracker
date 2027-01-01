import { checkHealth } from "@/server/health";

export const dynamic = "force-dynamic";

// Public: reports only status, database up/down and version.
export async function GET() {
  const { status, body } = await checkHealth();
  return Response.json(body, { status });
}
