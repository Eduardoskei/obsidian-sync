import { Body, Controller, Headers, Inject, Post, UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { PairDeviceDto, PairDeviceResponseDto, RefreshDeviceDto, UpgradeDeviceDto } from "./pairing.dto.js";
import { PairingService } from "./pairing.service.js";

@Controller("v1/devices")
@ApiTags("dispositivos")
export class PairingController {
  constructor(@Inject(PairingService) private readonly pairing: PairingService) {}

  @Post("pair")
  @ApiOperation({ summary: "Pareia um dispositivo com um código de uso único", description: "Consome um código de pareamento válido por 10 minutos e retorna uma única vez um token de acesso e um refresh token revogáveis para o dispositivo." })
  @ApiBody({ type: PairDeviceDto })
  @ApiCreatedResponse({ description: "Dispositivo pareado. Os tokens são retornados somente nesta resposta.", type: PairDeviceResponseDto })
  @ApiBadRequestResponse({ description: "O corpo da solicitação é inválido." })
  @ApiUnauthorizedResponse({ description: "O código de pareamento é inválido, expirou ou já foi usado." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível persistir o pareamento." })
  pair(@Body(new ValidationPipe({ expectedType: PairDeviceDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: PairDeviceDto): Promise<PairDeviceResponseDto> {
    return this.pairing.pair(body.code, body.deviceName);
  }

  @Post("refresh")
  @ApiOperation({ summary: "Renova os tokens de um dispositivo", description: "Valida o refresh token, rotaciona os tokens e permite repetir a mesma solicitação idempotente por até cinco minutos se a resposta se perder." })
  @ApiBody({ type: RefreshDeviceDto })
  @ApiCreatedResponse({ description: "Novo par de tokens do dispositivo.", type: PairDeviceResponseDto })
  @ApiBadRequestResponse({ description: "O corpo da solicitação é inválido." })
  @ApiUnauthorizedResponse({ description: "O refresh token é inválido, expirou ou foi revogado." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível renovar os tokens." })
  refresh(@Body(new ValidationPipe({ expectedType: RefreshDeviceDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: RefreshDeviceDto): Promise<PairDeviceResponseDto> {
    return this.pairing.refresh(body.deviceId, body.refreshToken, body.requestId);
  }

  @Post("upgrade")
  @ApiBearerAuth("device-token")
  @ApiOperation({ summary: "Atualiza a credencial de um dispositivo existente", description: "Troca uma única vez o token sem expiração de uma versão anterior pelo novo par de tokens, preservando o dispositivo pareado." })
  @ApiBody({ type: UpgradeDeviceDto })
  @ApiCreatedResponse({ description: "Novo par de tokens do dispositivo.", type: PairDeviceResponseDto })
  @ApiBadRequestResponse({ description: "O corpo da solicitação é inválido." })
  @ApiUnauthorizedResponse({ description: "A credencial antiga é inválida, já foi atualizada ou foi revogada." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível atualizar os tokens." })
  upgrade(
    @Headers("authorization") authorization: string | undefined,
    @Body(new ValidationPipe({ expectedType: UpgradeDeviceDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: UpgradeDeviceDto,
  ): Promise<PairDeviceResponseDto> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!token) throw new UnauthorizedException("A credencial do dispositivo é obrigatória.");
    return this.pairing.upgradeLegacyToken(token, body.requestId);
  }
}
