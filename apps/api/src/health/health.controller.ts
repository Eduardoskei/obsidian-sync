import { Controller, Get, Inject } from "@nestjs/common";
import { ApiInternalServerErrorResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "../prisma/prisma.service.js";

@Controller("health")
@ApiTags("saúde")
export class HealthController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get("live")
  @ApiOperation({ summary: "Verifica se o processo da API está em execução" })
  @ApiOkResponse({ description: "O processo da API está em execução.", schema: { example: { status: "ok" } } })
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  @Get("ready")
  @ApiOperation({ summary: "Verifica se a API consegue acessar o PostgreSQL" })
  @ApiOkResponse({ description: "A API consegue acessar o PostgreSQL.", schema: { example: { status: "ok" } } })
  @ApiInternalServerErrorResponse({ description: "A consulta de disponibilidade do banco de dados falhou." })
  async ready(): Promise<{ status: "ok" }> {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: "ok" };
  }
}
