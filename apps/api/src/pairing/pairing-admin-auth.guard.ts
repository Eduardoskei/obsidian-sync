import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service.js";
import { verifyAdminPassword } from "./admin-password.js";

export type AuthenticatedPairingAdminRequest = Request & { pairingAdminUserId: string };

@Injectable()
export class PairingAdminAuthGuard implements CanActivate {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedPairingAdminRequest>();
    const authorization = request.header("authorization") ?? "";
    if (!authorization.startsWith("Basic ")) throw new UnauthorizedException("Administrative credentials are required");

    let decoded: string;
    try {
      decoded = Buffer.from(authorization.slice(6).trim(), "base64").toString("utf8");
    } catch {
      throw new UnauthorizedException("Administrative credentials are invalid");
    }
    const separator = decoded.indexOf(":");
    if (separator < 1) throw new UnauthorizedException("Administrative credentials are invalid");

    const username = decoded.slice(0, separator);
    const password = decoded.slice(separator + 1);
    const admin = await this.prisma.user.findUnique({
      where: { adminUsername: username },
      select: { id: true, adminPasswordHash: true },
    });
    if (!admin?.adminPasswordHash || !(await verifyAdminPassword(password, admin.adminPasswordHash))) {
      throw new UnauthorizedException("Administrative credentials are invalid");
    }

    request.pairingAdminUserId = admin.id;
    return true;
  }
}
