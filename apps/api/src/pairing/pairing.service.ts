import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

@Injectable()
export class PairingService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async createPairingCode(userId: string): Promise<{ code: string; expiresAt: Date }> {
    const code = randomBytes(18).toString("base64url");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await this.prisma.pairingCode.create({
      data: { userId, codeHash: hashSecret(code), expiresAt },
    });
    return { code, expiresAt };
  }

  async pair(code: string, deviceName: string): Promise<{ deviceId: string; deviceToken: string }> {
    const codeHash = hashSecret(code);
    const deviceToken = randomBytes(32).toString("base64url");
    const tokenHash = hashSecret(deviceToken);
    const now = new Date();

    const device = await this.prisma.$transaction(async (transaction) => {
      const pairingCode = await transaction.pairingCode.findUnique({ where: { codeHash } });
      if (!pairingCode || pairingCode.consumedAt || pairingCode.expiresAt <= now) {
        throw new UnauthorizedException("Pairing code is invalid or expired");
      }

      const claimed = await transaction.pairingCode.updateMany({
        where: { id: pairingCode.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) throw new UnauthorizedException("Pairing code is invalid or expired");

      return transaction.device.create({
        data: { userId: pairingCode.userId, name: deviceName, tokenHash },
        select: { id: true },
      });
    });

    return { deviceId: device.id, deviceToken };
  }
}
