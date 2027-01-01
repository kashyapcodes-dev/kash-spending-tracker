/** Starts the sync worker inside the web server when WORKER_MODE=inline (ADR-0004). */
export async function register(): Promise<void> {
  // The literal comparison lets Next drop the Node-only import from the edge bundle.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startInlineWorker } = await import("./instrumentation-node");
    await startInlineWorker();
  }
}
