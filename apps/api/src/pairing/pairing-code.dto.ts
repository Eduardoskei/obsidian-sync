import { ApiProperty } from "@nestjs/swagger";

export class PairingCodeResponseDto {
  @ApiProperty({ type: String, description: "Código de uso único para informar no plugin Vault Sync. O servidor armazena somente o hash SHA-256.", example: "j3crF_3k8H1f2wQvKp9gRXqY" })
  code!: string;

  @ApiProperty({ type: String, description: "Data e hora de expiração em UTC. O código expira 10 minutos após a criação.", format: "date-time", example: "2026-12-23T19:10:00.000Z" })
  expiresAt!: Date;
}
