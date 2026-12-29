import { Transform } from "class-transformer";
import { IsString, Length } from "class-validator";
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

  @ApiProperty({ type: String, description: "Token bearer retornado uma única vez. Armazene-o no dispositivo e nunca o registre em logs.", example: "token-aleatorio-do-dispositivo-base64url" })
  deviceToken!: string;
}
