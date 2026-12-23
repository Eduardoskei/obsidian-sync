import { Transform } from "class-transformer";
import { IsString, Length } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class CreateVaultDto {
  @ApiProperty({ type: String, description: "Display name of the personal remote Vault.", example: "Personal Notes", minLength: 1, maxLength: 100 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name!: string;
}

export class VaultResponseDto {
  @ApiProperty({ type: String, description: "Stable Vault ID.", format: "uuid", example: "f71a218c-7777-4b8f-aaf0-51de7fd1f37e" })
  id!: string;

  @ApiProperty({ type: String, description: "Vault display name.", example: "Personal Notes" })
  name!: string;

  @ApiProperty({ type: String, description: "Creation time in UTC.", format: "date-time", example: "2026-12-22T12:00:00.000Z" })
  createdAt!: Date;

  @ApiProperty({ type: String, description: "Last metadata update time in UTC.", format: "date-time", example: "2026-12-22T12:00:00.000Z" })
  updatedAt!: Date;
}
