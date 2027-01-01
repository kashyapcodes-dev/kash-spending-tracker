import { getContainer } from "./server/container";

export async function startInlineWorker(): Promise<void> {
  const { config } = getContainer();
  if (config.WORKER_MODE !== "inline") return;
  const { startWorker } = await import("./server/queue");
  await startWorker();
}
