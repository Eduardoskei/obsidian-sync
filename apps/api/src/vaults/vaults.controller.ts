import { Body, ConflictException, Controller, Get, Inject, Post, Req, UseGuards, ValidationPipe } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiCreatedResponse, ApiInternalServerErrorResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { Prisma } from "../generated/prisma/client.js";
import { DeviceAuthGuard, type AuthenticatedRequest } from "../devices/device-auth.guard.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { CreateVaultDto, VaultResponseDto } from "./vaults.dto.js";

@Controller("v1/vaults")
@UseGuards(DeviceAuthGuard)
@ApiTags("Vaults")
@ApiBearerAuth("device-token")
export class VaultsController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: "Lista os Vaults disponíveis para o dispositivo autenticado" })
  @ApiOkResponse({ description: "Vaults pertencentes ao proprietário pessoal do dispositivo.", type: VaultResponseDto, isArray: true })
  @ApiUnauthorizedResponse({ description: "O token do dispositivo não foi informado, é inválido ou foi revogado." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível carregar os Vaults." })
  list(@Req() request: AuthenticatedRequest) {
    return this.prisma.vault.findMany({
      where: { userId: request.device.userId },
      select: { id: true, name: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: "asc" },
    });
  }

  @Post()
  @ApiOperation({ summary: "Cria um Vault remoto para o proprietário autenticado" })
  @ApiBody({ type: CreateVaultDto })
  @ApiCreatedResponse({ description: "Vault criado.", type: VaultResponseDto })
  @ApiBadRequestResponse({ description: "O corpo da solicitação é inválido." })
  @ApiUnauthorizedResponse({ description: "O token do dispositivo não foi informado, é inválido ou foi revogado." })
  @ApiConflictResponse({ description: "Já existe um Vault com esse nome para o proprietário." })
  @ApiInternalServerErrorResponse({ description: "Não foi possível persistir o Vault." })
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
