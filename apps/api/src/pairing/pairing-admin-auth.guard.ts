import { CanActivate, ExecutionContext, HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service.js";
import { verifyAdminPassword } from "./admin-password.js";

export type AuthenticatedPairingAdminRequest = Request & { pairingAdminUserId: string };

@Injectable()
export class PairingAdminAuthGuard implements CanActivate {
  private static readonly MAX_FAILURES = 5;
  private static readonly WINDOW_MS = 15 * 60 * 1000;
  private static readonly BLOCK_MS = 15 * 60 * 1000;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedPairingAdminRequest>();
    const authorization = request.header("authorization") ?? "";
    let username = "";
    let password = "";
    let decoded: string;
    if (authorization.startsWith("Basic ")) {
      try {
        decoded = Buffer.from(authorization.slice(6).trim(), "base64").toString("utf8");
        const separator = decoded.indexOf(":");
        if (separator > 0) {
          username = decoded.slice(0, separator);
          password = decoded.slice(separator + 1);
        }
      } catch {
        // Continue through the same generic failure path as invalid credentials.
      }
    }

    const admin = await this.prisma.user.findUnique({
      where: { adminUsername: username },
      select: { id: true, adminPasswordHash: true },
    });
    const rateLimitUser = admin ?? await this.prisma.user.findFirst({
      where: { adminUsername: { not: null } },
      select: { id: true, adminPasswordHash: true },
    });
    if (!rateLimitUser) throw new UnauthorizedException("Administrative credentials are invalid");

    const blockedUntil = await this.getBlockedUntil(rateLimitUser.id);
    if (blockedUntil && blockedUntil > new Date()) throw new HttpException("Muitas tentativas. Tente novamente após o bloqueio temporário.", HttpStatus.TOO_MANY_REQUESTS);

    if (!admin?.adminPasswordHash || !(await verifyAdminPassword(password, admin.adminPasswordHash))) {
      const failure = await this.recordFailure(rateLimitUser.id);
      if (failure.blocked) throw new HttpException("Muitas tentativas. Tente novamente após o bloqueio temporário.", HttpStatus.TOO_MANY_REQUESTS);
      throw new UnauthorizedException("Administrative credentials are invalid");
    }

    await this.prisma.adminAuthState.deleteMany({ where: { userId: admin.id } });
    request.pairingAdminUserId = admin.id;
    return true;
  }

  private async getBlockedUntil(userId: string): Promise<Date | null> {
    return (await this.prisma.adminAuthState.findUnique({ where: { userId }, select: { blockedUntil: true } }))?.blockedUntil ?? null;
  }

  private async recordFailure(userId: string): Promise<{ blocked: boolean }> {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.adminAuthState.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      const [state] = await transaction.$queryRaw<Array<{ failed_attempts: number; window_started_at: Date; blocked_until: Date | null }>>`
        SELECT failed_attempts, window_started_at, blocked_until
        FROM admin_auth_states
        WHERE user_id = ${userId}::uuid
        FOR UPDATE
      `;
      const now = new Date();
      if (state?.blocked_until && state.blocked_until > now) return { blocked: true };
      const withinWindow = state && (!state.blocked_until || state.blocked_until <= now)
        && state.failed_attempts < PairingAdminAuthGuard.MAX_FAILURES
        && now.getTime() - state.window_started_at.getTime() < PairingAdminAuthGuard.WINDOW_MS;
      const failedAttempts = (withinWindow ? state.failed_attempts : 0) + 1;
      const blocked = failedAttempts >= PairingAdminAuthGuard.MAX_FAILURES;
      await transaction.adminAuthState.update({
        where: { userId },
        data: {
          failedAttempts,
          windowStartedAt: withinWindow ? state.window_started_at : now,
          blockedUntil: blocked ? new Date(now.getTime() + PairingAdminAuthGuard.BLOCK_MS) : null,
        },
      });
      return { blocked };
    });
  }
}
