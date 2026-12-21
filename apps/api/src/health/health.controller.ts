import { Controller, Get, Inject } from "@nestjs/common";
import { ApiInternalServerErrorResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "../prisma/prisma.service.js";

@Controller("health")
@ApiTags("health")
export class HealthController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get("live")
  @ApiOperation({ summary: "Check whether the API process is running" })
  @ApiOkResponse({ description: "The API process is running.", schema: { example: { status: "ok" } } })
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  @Get("ready")
  @ApiOperation({ summary: "Check whether the API can reach PostgreSQL" })
  @ApiOkResponse({ description: "The API can reach PostgreSQL.", schema: { example: { status: "ok" } } })
  @ApiInternalServerErrorResponse({ description: "The database health query failed." })
  async ready(): Promise<{ status: "ok" }> {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: "ok" };
  }
}
