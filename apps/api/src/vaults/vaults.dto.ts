import { Transform } from "class-transformer";
import { IsString, Length } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class CreateVaultDto {
  @ApiProperty({ type: String, description: "Nome de exibição do Vault remoto pessoal.", example: "Notas pessoais", minLength: 1, maxLength: 100 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name!: string;
}

export class VaultResponseDto {
  @ApiProperty({ type: String, description: "ID estável do Vault.", format: "uuid", example: "f71a218c-7777-4b8f-aaf0-51de7fd1f37e" })
  id!: string;

  @ApiProperty({ type: String, description: "Nome de exibição do Vault.", example: "Notas pessoais" })
  name!: string;

  @ApiProperty({ type: String, description: "Data e hora de criação em UTC.", format: "date-time", example: "2026-12-22T12:00:00.000Z" })
  createdAt!: Date;

  @ApiProperty({ type: String, description: "Data e hora da última atualização dos metadados em UTC.", format: "date-time", example: "2026-12-22T12:00:00.000Z" })
  updatedAt!: Date;
}
