import { Body, ConflictException, Controller, Get, Inject, Post, Req, UseGuards, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { Prisma } from "../generated/prisma/client.js";
import { DeviceAuthGuard, type AuthenticatedRequest } from "../devices/device-auth.guard.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { CreateVaultDto, VaultResponseDto } from "./vaults.dto.js";

@Controller("v1/vaults")
@UseGuards(DeviceAuthGuard)
@ApiTags("vaults")
@ApiBearerAuth("device-token")
export class VaultsController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: "List Vaults available to the authenticated device" })
  @ApiOkResponse({ description: "Vaults owned by the device's personal owner.", type: VaultResponseDto, isArray: true })
  @ApiUnauthorizedResponse({ description: "The device token is missing, invalid, or revoked." })
  @ApiInternalServerErrorResponse({ description: "Vaults could not be loaded." })
  list(@Req() request: AuthenticatedRequest) {
    return this.prisma.vault.findMany({
      where: { userId: request.device.userId },
      select: { id: true, name: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: "asc" },
    });
  }

  @Post()
  @ApiOperation({ summary: "Create a remote Vault for the authenticated owner" })
  @ApiBody({ type: CreateVaultDto })
  @ApiCreatedResponse({ description: "Vault created.", type: VaultResponseDto })
  @ApiBadRequestResponse({ description: "The request body is invalid." })
  @ApiUnauthorizedResponse({ description: "The device token is missing, invalid, or revoked." })
  @ApiConflictResponse({ description: "A Vault with this name already exists for the owner." })
  @ApiInternalServerErrorResponse({ description: "The Vault could not be persisted." })
  async create(@Req() request: AuthenticatedRequest, @Body(new ValidationPipe({ expectedType: CreateVaultDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) body: CreateVaultDto) {
    try {
      return await this.prisma.vault.create({
        data: { userId: request.device.userId, name: body.name },
        select: { id: true, name: true, createdAt: true, updatedAt: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("A Vault with this name already exists");
      }
      throw error;
    }
  }
}
