CREATE UNIQUE INDEX "notes_live_vault_path_key"
ON "notes" ("vault_id", "path")
WHERE "deleted_at" IS NULL;
