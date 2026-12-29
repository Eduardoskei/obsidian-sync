import { Transform } from "class-transformer";
import { IsIn, IsInt, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { ChangeRecord, NoteSnapshot, OperationResult, PullPage } from "@obsidian-sync/contracts";

export class PushNoteDto {
  @ApiProperty({ type: String, description: "Chave de idempotência globalmente única desta operação.", format: "uuid", example: "c1b0f35a-6704-4e62-b4d3-5df6e977141c" })
  @IsUUID()
  opId!: string;

  @ApiProperty({ type: String, description: "ID estável da nota, independente do caminho do arquivo.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" })
  @IsUUID()
  noteId!: string;

  @ApiProperty({ type: String, description: "Operação a aplicar.", enum: ["create", "update", "rename", "delete"], example: "create" })
  @IsIn(["create", "update", "rename", "delete"])
  kind!: "create" | "update" | "rename" | "delete";

  @ApiPropertyOptional({ type: Number, description: "Versão usada como base. Obrigatória para alteração, renomeação e exclusão; nula para criação.", example: 3, nullable: true })
  @ValidateIf((dto: PushNoteDto) => dto.kind !== "create")
  @IsInt()
  @Min(1)
  baseVersion?: number | null;

  @ApiPropertyOptional({ type: String, description: "Conteúdo Markdown inicial ou atualizado. Obrigatório para criação e alteração; limite de 2 MiB em UTF-8.", example: "# Ideias\n", maxLength: 2097152 })
  @ValidateIf((dto: PushNoteDto) => dto.kind === "create" || dto.kind === "update")
  @IsString()
  content?: string;

  @ApiPropertyOptional({ type: String, description: "Caminho da nota relativo ao Vault. Obrigatório para criação e renomeação.", example: "Ideias/Sincronizacao.md", maxLength: 1024 })
  @ValidateIf((dto: PushNoteDto) => dto.kind === "create" || dto.kind === "rename")
  @IsString()
  @MaxLength(1024)
  path?: string;
}

export class PullNotesQueryDto {
  @ApiProperty({ type: Number, description: "Retorna as alterações posteriores a este cursor.", example: 0, minimum: 0 })
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(0)
  afterCursor!: number;

  @ApiPropertyOptional({ type: Number, description: "Quantidade máxima de alterações a retornar. O padrão é 100 e o limite é 250.", example: 100, minimum: 1, maximum: 250 })
  @Transform(({ value }) => value === undefined ? undefined : Number(value))
  @ValidateIf((dto: PullNotesQueryDto) => dto.limit !== undefined)
  @IsInt()
  @Min(1)
  @Max(250)
  limit?: number;
}

export class BinaryPushQueryDto {
  @ApiProperty({ type: String, description: "Chave de idempotência globalmente única desta operação de arquivo.", format: "uuid", example: "c1b0f35a-6704-4e62-b4d3-5df6e977141c" })
  @IsUUID() opId!: string;
  @ApiProperty({ type: String, description: "ID estável do arquivo no Vault.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" })
  @IsUUID() noteId!: string;
  @ApiProperty({ type: String, description: "Operação de arquivo binário.", enum: ["create", "update", "rename", "delete"], example: "create" })
  @IsIn(["create", "update", "rename", "delete"]) kind!: "create" | "update" | "rename" | "delete";
  @ApiPropertyOptional({ type: Number, description: "Versão base para alteração, renomeação ou exclusão; deve ser 1 ou maior.", example: 3, minimum: 1 })
  @ValidateIf((dto: BinaryPushQueryDto) => dto.kind !== "create") @Transform(({ value }) => Number(value)) @IsInt() @Min(1) baseVersion?: number | null;
  @ApiPropertyOptional({ type: String, description: "Caminho do arquivo relativo ao Vault para criação ou renomeação.", example: "Anexos/diagrama.png", maxLength: 1024 })
  @ValidateIf((dto: BinaryPushQueryDto) => dto.kind === "create" || dto.kind === "rename") @IsString() @MaxLength(1024) path?: string;
}

export class NoteSnapshotDto implements NoteSnapshot {
  @ApiProperty({ type: String, description: "ID estável da nota.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" }) noteId!: string;
  @ApiProperty({ type: String, description: "Caminho normalizado do arquivo relativo ao Vault.", example: "Ideias/Sincronizacao.md" }) path!: string;
  @ApiProperty({ type: String, description: "Texto Markdown; nulo para metadados de arquivos binários e tombstones.", nullable: true, example: "# Ideias\n" }) content!: string | null;
  @ApiProperty({ type: Number, description: "Versão otimista aceita.", example: 4, minimum: 1 }) version!: number;
  @ApiProperty({ type: Boolean, description: "Indica se este snapshot representa um tombstone de exclusão.", example: false }) deleted!: boolean;
  @ApiProperty({ type: String, description: "SHA-256 dos bytes UTF-8 do Markdown ou dos bytes do arquivo binário; nulo para um tombstone.", nullable: true, example: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" }) contentHash!: string | null;
  @ApiProperty({ type: Boolean, description: "Indica se os bytes do arquivo estão disponíveis pela rota de conteúdo binário.", example: false }) isBinary!: boolean;
  @ApiProperty({ type: Number, description: "Tamanho do arquivo binário em bytes; nulo para Markdown e tombstones.", nullable: true, example: 34821 }) byteSize!: number | null;
}

export class OperationResultDto {
  @ApiProperty({ type: String, description: "Resultado durável da operação idempotente.", enum: ["applied", "conflict-preserved", "manual-resolution", "already-deleted", "rejected"], example: "applied" }) status!: OperationResult["status"];
  @ApiPropertyOptional({ description: "Snapshot da nota canônica, quando disponível.", type: NoteSnapshotDto, nullable: true, example: { noteId: "8d3be217-2a0e-4c44-a514-f1abfe73a235", path: "Ideias/Sincronizacao.md", content: "# Ideias\n", version: 4, deleted: false, contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", isBinary: false, byteSize: null } }) note?: NoteSnapshot | null;
  @ApiPropertyOptional({ type: String, description: "ID estável atribuído à cópia de conflito preservada.", format: "uuid", example: "4b9a118d-5a21-4d78-9e83-f365f30781f4" }) conflictNoteId?: string;
  @ApiPropertyOptional({ type: String, description: "Caminho tentado que exige resolução manual.", example: "Arquivo/Sincronizacao.md" }) attemptedPath?: string;
  @ApiPropertyOptional({ type: String, description: "Motivo da rejeição.", enum: ["note-id-already-exists"], example: "note-id-already-exists" }) reason?: "note-id-already-exists";
}

export class ChangeRecordDto implements ChangeRecord {
  @ApiProperty({ type: Number, description: "Cursor confirmado e monotônico do Vault.", example: 28 }) cursor!: number;
  @ApiProperty({ type: String, description: "ID da operação que gerou a alteração.", format: "uuid", example: "c1b0f35a-6704-4e62-b4d3-5df6e977141c" }) opId!: string;
  @ApiProperty({ type: String, description: "ID estável da nota neste snapshot.", format: "uuid", example: "8d3be217-2a0e-4c44-a514-f1abfe73a235" }) noteId!: string;
  @ApiProperty({ type: String, description: "Tipo de alteração.", enum: ["create", "update", "rename", "delete", "conflict-copy"], example: "create" }) kind!: ChangeRecord["kind"];
  @ApiProperty({ description: "Snapshot completo, seguro para reaplicação.", type: NoteSnapshotDto, example: { noteId: "8d3be217-2a0e-4c44-a514-f1abfe73a235", path: "Ideias/Sincronizacao.md", content: "# Ideias\n", version: 1, deleted: false, contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", isBinary: false, byteSize: null } }) note!: NoteSnapshotDto;
}

export class PullPageDto implements PullPage {
  @ApiProperty({ type: Number, description: "Maior cursor confirmado e visível no início da solicitação.", example: 30 }) upperBound!: number;
  @ApiProperty({ type: Number, description: "Cursor do último registro retornado, ou `upperBound` se a página estiver vazia.", example: 28 }) nextCursor!: number;
  @ApiProperty({ description: "Snapshots de notas ordenados e seguros para reaplicação.", type: ChangeRecordDto, isArray: true, example: [] }) changes!: ChangeRecordDto[];
  @ApiProperty({ type: Boolean, description: "Indica se outra solicitação pode retornar alterações até `upperBound`.", example: true }) hasMore!: boolean;
}
