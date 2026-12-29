ALTER TABLE "notes"
  ADD COLUMN "binary_content" BYTEA,
  ADD COLUMN "is_binary" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "byte_size" INTEGER;

ALTER TABLE "notes"
  ADD CONSTRAINT "notes_content_kind_check" CHECK (
    ("is_binary" = FALSE AND "binary_content" IS NULL AND "byte_size" IS NULL)
    OR ("is_binary" = TRUE AND "content" IS NULL AND "binary_content" IS NOT NULL AND "byte_size" >= 0)
    OR ("is_binary" = TRUE AND "deleted_at" IS NOT NULL AND "binary_content" IS NULL AND "byte_size" IS NULL)
  );

UPDATE "sync_changes"
SET "snapshot" = "snapshot" || '{"isBinary": false, "byteSize": null}'::jsonb
WHERE NOT ("snapshot" ? 'isBinary');

UPDATE "operation_receipts"
SET "result" = jsonb_set(
  "result",
  '{note}',
  ("result" -> 'note') || '{"isBinary": false, "byteSize": null}'::jsonb
)
WHERE jsonb_typeof("result" -> 'note') = 'object'
  AND NOT (("result" -> 'note') ? 'isBinary');
