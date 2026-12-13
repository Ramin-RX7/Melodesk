import { BULK_TAG_FIELDS, type BulkTagEdits, type BulkTagValues } from "../types/bulkTags";

export function normalizeBulkTagEdits(input: unknown): BulkTagEdits | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const parsed: BulkTagEdits = {};
  for (const field of BULK_TAG_FIELDS) {
    const edit = (input as Record<string, unknown>)[field];
    if (edit === undefined) continue;
    if (!edit || typeof edit !== "object" || !("mode" in edit)) return;
    if (edit.mode === "clear") {
      parsed[field] = { mode: "clear" };
    } else {
      if (edit.mode !== "replace" && edit.mode !== "fill") return;
      if (!("value" in edit) || typeof edit.value !== "string" || edit.value.includes("\0")) return;
      const value = edit.value.trim();
      if (!value || value.length > 1024 || (field === "year" && !/^[1-9]\d{3}$/.test(value)))
        return;
      parsed[field] = { mode: edit.mode, value };
    }
  }
  return parsed;
}

export function bulkTagChanges(values: BulkTagValues, edits: BulkTagEdits) {
  return BULK_TAG_FIELDS.flatMap((field) => {
    const edit = edits[field];
    if (!edit) return [];
    const before = values[field] ?? "";
    if (edit.mode === "fill" && before) return [];
    const after = edit.mode === "clear" ? "" : edit.value;
    return before === after ? [] : [{ field, before, after }];
  });
}
