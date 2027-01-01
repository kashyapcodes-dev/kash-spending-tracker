import { AppError } from "@kash/core";
import { handle } from "@/server/handler";

export const POST = handle(
  "importCsvPreview",
  async ({ actor, services, params, body }) => {
    const file = (body as unknown as FormData).get("file");
    if (!(file instanceof File)) {
      throw new AppError(
        "validation_failed",
        'Upload a CSV as multipart field "file"',
        [{ path: ["file"], message: "Missing file" }],
      );
    }
    return services.imports.previewCsv(actor, params.budgetId, {
      text: await file.text(),
      bytes: file.size,
    });
  },
);
