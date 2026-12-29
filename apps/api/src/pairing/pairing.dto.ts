import { Transform } from "class-transformer";
import { IsString, IsUUID, Length } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class PairDeviceDto {
  @ApiProperty({ type: String, description: "Código de pareamento de uso único criado no shell do servidor ou na página de instalação.", example: "t4J8jY5B0a9jK72eGm0gXgQp", minLength: 20, maxLength: 64 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(20, 64)
  code!: string;

  @ApiProperty({ type: String, description: "Nome legível desta instalação do Obsidian.", example: "Celular da Ana", minLength: 1, maxLength: 100 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  deviceName!: string;
}

export class PairDeviceResponseDto {
  @ApiProperty({ type: String, description: "ID estável do dispositivo pareado.", format: "uuid", example: "2606ce40-b385-4f15-b14e-672ddad90824" })
  deviceId!: string;

  @ApiProperty({ type: String, description: "Token de acesso bearer válido por 15 minutos. O servidor armazena somente seu hash.", example: "token-acesso-base64url" })
  deviceToken!: string;

  @ApiProperty({ type: String, description: "Token de renovação retornado uma única vez e rotacionado a cada renovação.", example: "token-renovacao-base64url" })
  refreshToken!: string;

  @ApiProperty({ type: String, description: "Data e hora de expiração do token de acesso em UTC.", format: "date-time", example: "2026-12-28T12:15:00.000Z" })
  expiresAt!: Date;

  @ApiProperty({ type: String, description: "Data e hora de expiração por inatividade do token de renovação em UTC.", format: "date-time", example: "2027-01-27T12:00:00.000Z" })
  refreshExpiresAt!: Date;
}

export class RefreshDeviceDto {
  @ApiProperty({ type: String, description: "ID do dispositivo associado aos tokens.", format: "uuid", example: "2606ce40-b385-4f15-b14e-672ddad90824" })
  @IsUUID()
  deviceId!: string;

  @ApiProperty({ type: String, description: "Token de renovação atual. Será substituído após a renovação.", example: "token-renovacao-base64url" })
  @IsString()
  @Length(32, 128)
  refreshToken!: string;

  @ApiProperty({ type: String, description: "UUID estável desta tentativa, reutilizado em caso de repetição por falha de rede.", format: "uuid", example: "6b5f8334-1540-4144-bafb-030e6d3ae0a2" })
  @IsUUID()
  requestId!: string;
}

export class UpgradeDeviceDto {
  @ApiProperty({ type: String, description: "UUID estável desta troca, reutilizado para repetir a solicitação se a resposta se perder.", format: "uuid", example: "6b5f8334-1540-4144-bafb-030e6d3ae0a2" })
  @IsUUID()
  requestId!: string;
}
