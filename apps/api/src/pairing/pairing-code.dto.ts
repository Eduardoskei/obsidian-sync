import { ApiProperty } from "@nestjs/swagger";

export class PairingCodeResponseDto {
  @ApiProperty({ type: String, description: "Single-use code to enter in the Vault Sync plugin. The server stores only its SHA-256 hash.", example: "j3crF_3k8H1f2wQvKp9gRXqY" })
  code!: string;

  @ApiProperty({ type: String, description: "UTC expiration time. The code expires 10 minutes after creation.", format: "date-time", example: "2026-12-23T19:10:00.000Z" })
  expiresAt!: Date;
}
