import { Transform } from "class-transformer";
import { IsString, Length } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class PairDeviceDto {
  @ApiProperty({ type: String, description: "Single-use pairing code issued from the server shell.", example: "t4J8jY5B0a9jK72eGm0gXgQp", minLength: 20, maxLength: 64 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(20, 64)
  code!: string;

  @ApiProperty({ type: String, description: "Human-readable name for this Obsidian installation.", example: "Pixel 9", minLength: 1, maxLength: 100 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  deviceName!: string;
}

export class PairDeviceResponseDto {
  @ApiProperty({ type: String, description: "Stable ID of the paired device.", format: "uuid", example: "2606ce40-b385-4f15-b14e-672ddad90824" })
  deviceId!: string;

  @ApiProperty({ type: String, description: "Bearer token returned once. Store it on the device and never log it.", example: "base64url-random-device-token" })
  deviceToken!: string;
}
