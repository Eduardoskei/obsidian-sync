import { Transform } from "class-transformer";
import { IsIn, IsInt, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { ChangeRecord, NoteSnapshot, OperationResult, PullPage } from "@obsidian-sync/contracts";

export class PushNoteDto {
  @ApiProperty({ type: String, description: "Globally unique idempotency key for this operation.", format: "uuid", example: "c1b0f35a-6704-4e62-b4d3-5df6e977141c" })
  @IsUUID()
  opId!: string;

  @ApiProperty({ type: String, description: "Stable note ID. It is not derived from the file path.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" })
  @IsUUID()
  noteId!: string;

  @ApiProperty({ type: String, description: "Operation to apply.", enum: ["create", "update", "rename", "delete"], example: "create" })
  @IsIn(["create", "update", "rename", "delete"])
  kind!: "create" | "update" | "rename" | "delete";

  @ApiPropertyOptional({ type: Number, description: "Version the operation was based on. Required for update, rename, and delete; null for create.", example: 3, nullable: true })
  @ValidateIf((dto: PushNoteDto) => dto.kind !== "create")
  @IsInt()
  @Min(1)
  baseVersion?: number | null;

  @ApiPropertyOptional({ type: String, description: "Initial or updated Markdown content. Required for create and update; UTF-8 size is limited to 2 MiB.", example: "# Ideas\n", maxLength: 2097152 })
  @ValidateIf((dto: PushNoteDto) => dto.kind === "create" || dto.kind === "update")
  @IsString()
  content?: string;

  @ApiPropertyOptional({ type: String, description: "Vault-relative note path. Required for create and rename.", example: "Ideas/Sync.md", maxLength: 1024 })
  @ValidateIf((dto: PushNoteDto) => dto.kind === "create" || dto.kind === "rename")
  @IsString()
  @MaxLength(1024)
  path?: string;
}

export class PullNotesQueryDto {
  @ApiProperty({ type: Number, description: "Return changes strictly after this cursor.", example: 0, minimum: 0 })
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(0)
  afterCursor!: number;

  @ApiPropertyOptional({ type: Number, description: "Maximum changes to return. Defaults to 100 and is capped at 250.", example: 100, minimum: 1, maximum: 250 })
  @Transform(({ value }) => value === undefined ? undefined : Number(value))
  @ValidateIf((dto: PullNotesQueryDto) => dto.limit !== undefined)
  @IsInt()
  @Min(1)
  @Max(250)
  limit?: number;
}

export class BinaryPushQueryDto {
  @ApiProperty({ type: String, description: "Globally unique idempotency key for this file operation.", format: "uuid", example: "c1b0f35a-6704-4e62-b4d3-5df6e977141c" })
  @IsUUID() opId!: string;
  @ApiProperty({ type: String, description: "Stable Vault file ID.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" })
  @IsUUID() noteId!: string;
  @ApiProperty({ type: String, description: "Binary file operation.", enum: ["create", "update", "rename", "delete"], example: "create" })
  @IsIn(["create", "update", "rename", "delete"]) kind!: "create" | "update" | "rename" | "delete";
  @ApiPropertyOptional({ type: Number, description: "Base version for update, rename, or delete; use 1 or greater.", example: 3, minimum: 1 })
  @ValidateIf((dto: BinaryPushQueryDto) => dto.kind !== "create") @Transform(({ value }) => Number(value)) @IsInt() @Min(1) baseVersion?: number | null;
  @ApiPropertyOptional({ type: String, description: "Vault-relative file path for create or rename.", example: "Attachments/diagram.png", maxLength: 1024 })
  @ValidateIf((dto: BinaryPushQueryDto) => dto.kind === "create" || dto.kind === "rename") @IsString() @MaxLength(1024) path?: string;
}

export class NoteSnapshotDto implements NoteSnapshot {
  @ApiProperty({ type: String, description: "Stable note ID.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" }) noteId!: string;
  @ApiProperty({ type: String, description: "Normalized Vault-relative path.", example: "Ideas/Sync.md" }) path!: string;
  @ApiProperty({ type: String, description: "Markdown text; null for binary-file metadata and tombstones.", nullable: true, example: "# Ideas\n" }) content!: string | null;
  @ApiProperty({ type: Number, description: "Accepted optimistic version.", example: 4, minimum: 1 }) version!: number;
  @ApiProperty({ type: Boolean, description: "Whether this snapshot is a deletion tombstone.", example: false }) deleted!: boolean;
  @ApiProperty({ type: String, description: "SHA-256 of Markdown UTF-8 bytes or binary file bytes; null for a tombstone.", nullable: true, example: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" }) contentHash!: string | null;
  @ApiProperty({ type: Boolean, description: "True when file bytes are available through the binary content endpoint.", example: false }) isBinary!: boolean;
  @ApiProperty({ type: Number, description: "Binary file size in bytes, or null for Markdown and tombstones.", nullable: true, example: 34821 }) byteSize!: number | null;
}

export class OperationResultDto {
  @ApiProperty({ type: String, description: "Durable result of the idempotent operation.", enum: ["applied", "conflict-preserved", "manual-resolution", "already-deleted", "rejected"], example: "applied" }) status!: OperationResult["status"];
  @ApiPropertyOptional({ description: "Canonical note snapshot when available.", type: NoteSnapshotDto, nullable: true, example: { noteId: "8d3be217-2a0e-4c44-a514-f1abfe73a235", path: "Ideas/Sync.md", content: "# Ideas\n", version: 4, deleted: false, contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" } }) note?: NoteSnapshot | null;
  @ApiPropertyOptional({ type: String, description: "Stable ID assigned to a preserved conflict copy.", format: "uuid", example: "4b9a118d-5a21-4d78-9e83-f365f30781f4" }) conflictNoteId?: string;
  @ApiPropertyOptional({ type: String, description: "Attempted path that needs manual resolution.", example: "Archive/Sync.md" }) attemptedPath?: string;
  @ApiPropertyOptional({ type: String, description: "Rejection reason.", enum: ["note-id-already-exists"], example: "note-id-already-exists" }) reason?: "note-id-already-exists";
}

export class ChangeRecordDto implements ChangeRecord {
  @ApiProperty({ type: Number, description: "Monotonic per-Vault committed cursor.", example: 28 }) cursor!: number;
  @ApiProperty({ type: String, description: "Operation id that emitted the change.", format: "uuid", example: "c1b0f35a-6704-4e62-b4d3-5df6e977141c" }) opId!: string;
  @ApiProperty({ type: String, description: "Stable note ID in this snapshot.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" }) noteId!: string;
  @ApiProperty({ type: String, description: "Change kind.", enum: ["create", "update", "rename", "delete", "conflict-copy"], example: "create" }) kind!: ChangeRecord["kind"];
  @ApiProperty({ description: "Full replay-safe note snapshot.", type: NoteSnapshotDto, example: { noteId: "8d3be217-2a0e-4c44-a514-f1abfe73a235", path: "Ideas/Sync.md", content: "# Ideas\n", version: 1, deleted: false, contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" } }) note!: NoteSnapshotDto;
}

export class PullPageDto implements PullPage {
  @ApiProperty({ type: Number, description: "Highest committed cursor visible at request start.", example: 30 }) upperBound!: number;
  @ApiProperty({ type: Number, description: "Last returned cursor, or upperBound when the page is empty.", example: 28 }) nextCursor!: number;
  @ApiProperty({ description: "Ordered, replay-safe note snapshots.", type: ChangeRecordDto, isArray: true, example: [] }) changes!: ChangeRecordDto[];
  @ApiProperty({ type: Boolean, description: "Whether another request can return changes through upperBound.", example: true }) hasMore!: boolean;
}
