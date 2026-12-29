import { Controller, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBasicAuth, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiOperation, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { PairingAdminAuthGuard, type AuthenticatedPairingAdminRequest } from "./pairing-admin-auth.guard.js";
import { PairingService } from "./pairing.service.js";
import { PairingCodeResponseDto } from "./pairing-code.dto.js";

@Controller("v1/admin/pairing-codes")
@UseGuards(PairingAdminAuthGuard)
@ApiTags("administração")
@ApiBasicAuth("pairing-admin")
export class AdminPairingController {
  constructor(@Inject(PairingService) private readonly pairing: PairingService) {}

  @Post()
  @ApiOperation({ summary: "Gera um código de pareamento de uso único", description: "Cria um código válido por 10 minutos. Exige nome de usuário e senha administrativos na autenticação HTTP Basic; o código é retornado uma única vez e deve ser informado no plugin Vault Sync." })
  @ApiCreatedResponse({ description: "Código de pareamento de uso único criado.", type: PairingCodeResponseDto })
  @ApiUnauthorizedResponse({ description: "As credenciais administrativas não foram informadas ou são inválidas." })
  @ApiTooManyRequestsResponse({ description: "A conta administrativa está temporariamente bloqueada após falhas de autenticação." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível persistir o código de pareamento." })
  create(@Req() request: AuthenticatedPairingAdminRequest): Promise<PairingCodeResponseDto> {
    return this.pairing.createPairingCode(request.pairingAdminUserId);
  }
}
