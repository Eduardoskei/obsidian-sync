ALTER TABLE "devices"
ALTER COLUMN "token_hash" DROP NOT NULL,
ADD COLUMN "access_token_hash" CHAR(64),
ADD COLUMN "access_expires_at" TIMESTAMPTZ(3),
ADD COLUMN "refresh_token_hash" CHAR(64),
ADD COLUMN "refresh_expires_at" TIMESTAMPTZ(3),
ADD COLUMN "refresh_absolute_expires_at" TIMESTAMPTZ(3),
ADD COLUMN "last_credential_request_id" UUID,
ADD COLUMN "last_credential_proof_hash" CHAR(64),
ADD COLUMN "last_credential_response" TEXT,
ADD COLUMN "last_credential_response_expires_at" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "devices_access_token_hash_key" ON "devices"("access_token_hash");
CREATE UNIQUE INDEX "devices_refresh_token_hash_key" ON "devices"("refresh_token_hash");

CREATE TABLE "admin_auth_states" (
    "user_id" UUID NOT NULL,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "window_started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blocked_until" TIMESTAMPTZ(3),
    CONSTRAINT "admin_auth_states_pkey" PRIMARY KEY ("user_id")
);

ALTER TABLE "admin_auth_states"
ADD CONSTRAINT "admin_auth_states_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
