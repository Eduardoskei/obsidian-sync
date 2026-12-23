import { Controller, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBasicAuth, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { PairingAdminAuthGuard, type AuthenticatedPairingAdminRequest } from "./pairing-admin-auth.guard.js";
import { PairingService } from "./pairing.service.js";
import { PairingCodeResponseDto } from "./pairing-code.dto.js";

@Controller("v1/admin/pairing-codes")
@UseGuards(PairingAdminAuthGuard)
@ApiTags("admin")
@ApiBasicAuth("pairing-admin")
export class AdminPairingController {
  constructor(@Inject(PairingService) private readonly pairing: PairingService) {}

  @Post()
  @ApiOperation({ summary: "Generate a one-time device pairing code", description: "Creates a code valid for 10 minutes. Administrative username and password are required with HTTP Basic authentication; the code is returned once and must be entered in the Vault Sync plugin." })
  @ApiCreatedResponse({ description: "A single-use pairing code was created.", type: PairingCodeResponseDto })
  @ApiUnauthorizedResponse({ description: "Administrative credentials are missing or invalid." })
  @ApiInternalServerErrorResponse({ description: "The pairing code could not be persisted." })
  create(@Req() request: AuthenticatedPairingAdminRequest): Promise<PairingCodeResponseDto> {
    return this.pairing.createPairingCode(request.pairingAdminUserId);
  }
}
