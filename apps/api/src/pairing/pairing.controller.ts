import { Body, Controller, Inject, Post, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBody, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { PairDeviceDto, PairDeviceResponseDto } from "./pairing.dto.js";
import { PairingService } from "./pairing.service.js";

@Controller("v1/devices")
@ApiTags("dispositivos")
export class PairingController {
  constructor(@Inject(PairingService) private readonly pairing: PairingService) {}

  @Post("pair")
  @ApiOperation({ summary: "Pareia um dispositivo com um código de uso único", description: "Consome um código de pareamento válido por 10 minutos e retorna uma única vez um token bearer revogável para o dispositivo." })
  @ApiBody({ type: PairDeviceDto })
  @ApiCreatedResponse({ description: "Dispositivo pareado. O token é retornado somente nesta resposta.", type: PairDeviceResponseDto })
  @ApiBadRequestResponse({ description: "O corpo da solicitação é inválido." })
  @ApiUnauthorizedResponse({ description: "O código de pareamento é inválido, expirou ou já foi usado." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível persistir o pareamento." })
  pair(@Body(new ValidationPipe({ expectedType: PairDeviceDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: PairDeviceDto): Promise<PairDeviceResponseDto> {
    return this.pairing.pair(body.code, body.deviceName);
  }
}
