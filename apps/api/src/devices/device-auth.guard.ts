import { createHash } from "node:crypto";
import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service.js";

export interface AuthenticatedDevice {
  id: string;
  userId: string;
}

export type AuthenticatedRequest = Request & { device: AuthenticatedDevice };

@Injectable()
export class DeviceAuthGuard implements CanActivate {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.header("authorization");
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!token) throw new UnauthorizedException();

    const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
    const device = await this.prisma.device.findFirst({
      where: {
        revokedAt: null,
        OR: [
          { tokenHash, accessTokenHash: null },
          { accessTokenHash: tokenHash, accessExpiresAt: { gt: new Date() } },
        ],
      },
      select: { id: true, userId: true },
    });
    if (!device) throw new UnauthorizedException();
    request.device = device;
    return true;
  }
}
