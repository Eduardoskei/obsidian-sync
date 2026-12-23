import { Body, Controller, Inject, Post, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBody, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { PairDeviceDto, PairDeviceResponseDto } from "./pairing.dto.js";
import { PairingService } from "./pairing.service.js";

@Controller("v1/devices")
@ApiTags("devices")
export class PairingController {
  constructor(@Inject(PairingService) private readonly pairing: PairingService) {}

  @Post("pair")
  @ApiOperation({ summary: "Pair a device with a one-time code", description: "Consumes a 10-minute pairing code and returns a revocable device bearer token once." })
  @ApiBody({ type: PairDeviceDto })
  @ApiCreatedResponse({ description: "Device paired. The token is returned only in this response.", type: PairDeviceResponseDto })
  @ApiBadRequestResponse({ description: "The request body is invalid." })
  @ApiUnauthorizedResponse({ description: "The pairing code is invalid, expired, or already used." })
  @ApiInternalServerErrorResponse({ description: "Pairing could not be persisted." })
  pair(@Body(new ValidationPipe({ expectedType: PairDeviceDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: PairDeviceDto): Promise<PairDeviceResponseDto> {
    return this.pairing.pair(body.code, body.deviceName);
  }
}
