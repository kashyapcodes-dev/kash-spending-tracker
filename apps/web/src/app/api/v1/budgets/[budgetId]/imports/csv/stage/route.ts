import { AppError } from "@kash/core";
import { handle } from "@/server/handler";

export const POST = handle(
  "stageCsv",
  async ({ actor, services, params, body }) => {
    const form = body as unknown as FormData;
    const file = form.get("file");
    if (!(file instanceof File))
      throw new AppError(
        "validation_failed",
        'Upload a CSV as multipart field "file"',
        [{ path: ["file"], message: "Missing file" }],
      );
    const presetId = form.get("presetId");
    const rawMapping = form.get("mapping");
    let mapping: unknown;
    if (typeof rawMapping === "string") {
      try {
        mapping = JSON.parse(rawMapping);
      } catch {
        throw new AppError("validation_failed", "mapping must be JSON", [
          { path: ["mapping"], message: "Not valid JSON" },
        ]);
      }
    }
    const label = form.get("label");
    const accountId = form.get("accountId");
    return services.staging.stage(
      actor,
      params.budgetId,
      {
        text: await file.text(),
        bytes: file.size,
        label:
          typeof label === "string" && label
            ? label.slice(0, 200)
            : file.name || "CSV import",
      },
      {
        mapping,
        presetId:
          typeof presetId === "string" && presetId ? presetId : undefined,
        accountId:
          typeof accountId === "string" && accountId ? accountId : undefined,
      },
    );
  },
);
