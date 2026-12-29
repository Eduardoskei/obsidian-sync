import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export interface DeviceCredentials {
  deviceId: string;
  deviceToken: string;
  refreshToken: string;
  expiresAt: Date;
  refreshExpiresAt: Date;
}

const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_IDLE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_ABSOLUTE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const CREDENTIAL_RETRY_TTL_MS = 5 * 60 * 1000;

function responseKey(): Buffer {
  const encoded = process.env.DEVICE_TOKEN_RESPONSE_KEY ?? "";
  const key = Buffer.from(encoded, "base64url");
  if (key.length !== 32) throw new Error("DEVICE_TOKEN_RESPONSE_KEY must be a stable 32-byte base64url key");
  return key;
}

export function assertDeviceTokenResponseKeyConfigured(): void {
  responseKey();
}

function encryptCredentials(credentials: DeviceCredentials, requestId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", responseKey(), iv);
  cipher.setAAD(Buffer.from(`${credentials.deviceId}:${requestId}`, "utf8"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

function decryptCredentials(encoded: string, deviceId: string, requestId: string): DeviceCredentials {
  const [ivText, tagText, dataText] = encoded.split(".");
  if (!ivText || !tagText || !dataText) throw new Error("Stored credential response is malformed");
  const decipher = createDecipheriv("aes-256-gcm", responseKey(), Buffer.from(ivText, "base64url"));
  decipher.setAAD(Buffer.from(`${deviceId}:${requestId}`, "utf8"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(dataText, "base64url")), decipher.final()]).toString("utf8")) as DeviceCredentials;
}

function issueCredentials(deviceId: string, now: Date, absoluteExpiresAt = new Date(now.getTime() + REFRESH_ABSOLUTE_TTL_MS)): DeviceCredentials {
  return {
    deviceId,
    deviceToken: randomBytes(32).toString("base64url"),
    refreshToken: randomBytes(32).toString("base64url"),
    expiresAt: new Date(now.getTime() + ACCESS_TTL_MS),
    refreshExpiresAt: new Date(Math.min(now.getTime() + REFRESH_IDLE_TTL_MS, absoluteExpiresAt.getTime())),
  };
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

  async pair(code: string, deviceName: string): Promise<DeviceCredentials> {
    const codeHash = hashSecret(code);
    const now = new Date();

    const credentials = await this.prisma.$transaction(async (transaction) => {
      const pairingCode = await transaction.pairingCode.findUnique({ where: { codeHash } });
      if (!pairingCode || pairingCode.consumedAt || pairingCode.expiresAt <= now) {
        throw new UnauthorizedException("Pairing code is invalid or expired");
      }

      const claimed = await transaction.pairingCode.updateMany({
        where: { id: pairingCode.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) throw new UnauthorizedException("Pairing code is invalid or expired");

      const created = await transaction.device.create({
        data: { userId: pairingCode.userId, name: deviceName },
        select: { id: true },
      });
      const credentials = issueCredentials(created.id, now);
      await transaction.device.update({
        where: { id: created.id },
        data: {
          accessTokenHash: hashSecret(credentials.deviceToken),
          accessExpiresAt: credentials.expiresAt,
          refreshTokenHash: hashSecret(credentials.refreshToken),
          refreshExpiresAt: credentials.refreshExpiresAt,
          refreshAbsoluteExpiresAt: new Date(now.getTime() + REFRESH_ABSOLUTE_TTL_MS),
        },
      });
      return credentials;
    });

    return credentials;
  }

  async refresh(deviceId: string, refreshToken: string, requestId: string): Promise<DeviceCredentials> {
    const proofHash = hashSecret(refreshToken);
    const now = new Date();
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, revokedAt: null } });
    if (!device) throw new UnauthorizedException("Refresh credential is invalid or expired");
    if (device.lastCredentialRequestId === requestId && device.lastCredentialProofHash === proofHash && device.lastCredentialResponse && device.lastCredentialResponseExpiresAt && device.lastCredentialResponseExpiresAt > now) {
      return decryptCredentials(device.lastCredentialResponse, device.id, requestId);
    }
    if (device.refreshTokenHash !== proofHash || !device.refreshExpiresAt || device.refreshExpiresAt <= now || !device.refreshAbsoluteExpiresAt || device.refreshAbsoluteExpiresAt <= now) {
      throw new UnauthorizedException("Refresh credential is invalid or expired");
    }

    const credentials = issueCredentials(device.id, now, device.refreshAbsoluteExpiresAt);
    const encryptedResponse = encryptCredentials(credentials, requestId);
    const updated = await this.prisma.device.updateMany({
      where: { id: device.id, refreshTokenHash: proofHash, revokedAt: null },
      data: {
        accessTokenHash: hashSecret(credentials.deviceToken),
        accessExpiresAt: credentials.expiresAt,
        refreshTokenHash: hashSecret(credentials.refreshToken),
        refreshExpiresAt: credentials.refreshExpiresAt,
        lastCredentialRequestId: requestId,
        lastCredentialProofHash: proofHash,
        lastCredentialResponse: encryptedResponse,
        lastCredentialResponseExpiresAt: new Date(now.getTime() + CREDENTIAL_RETRY_TTL_MS),
      },
    });
    if (updated.count !== 1) {
      const retry = await this.prisma.device.findFirst({ where: { id: device.id, lastCredentialRequestId: requestId, lastCredentialProofHash: proofHash, revokedAt: null } });
      if (retry?.lastCredentialResponse && retry.lastCredentialResponseExpiresAt && retry.lastCredentialResponseExpiresAt > new Date()) return decryptCredentials(retry.lastCredentialResponse, device.id, requestId);
      throw new UnauthorizedException("Refresh credential is invalid or expired");
    }
    return credentials;
  }

  async upgradeLegacyToken(legacyToken: string, requestId: string): Promise<DeviceCredentials> {
    const proofHash = hashSecret(legacyToken);
    const now = new Date();
    const retry = await this.prisma.device.findFirst({ where: { lastCredentialRequestId: requestId, lastCredentialProofHash: proofHash, revokedAt: null } });
    if (retry?.lastCredentialResponse && retry.lastCredentialResponseExpiresAt && retry.lastCredentialResponseExpiresAt > now) return decryptCredentials(retry.lastCredentialResponse, retry.id, requestId);
    const device = await this.prisma.device.findFirst({ where: { tokenHash: proofHash, revokedAt: null } });
    if (!device) {
      throw new UnauthorizedException("Legacy device credential is invalid or already upgraded");
    }
    const credentials = issueCredentials(device.id, now);
    const encryptedResponse = encryptCredentials(credentials, requestId);
    const updated = await this.prisma.device.updateMany({
      where: { id: device.id, tokenHash: proofHash, accessTokenHash: null, revokedAt: null },
      data: {
        tokenHash: null,
        accessTokenHash: hashSecret(credentials.deviceToken),
        accessExpiresAt: credentials.expiresAt,
        refreshTokenHash: hashSecret(credentials.refreshToken),
        refreshExpiresAt: credentials.refreshExpiresAt,
        refreshAbsoluteExpiresAt: new Date(now.getTime() + REFRESH_ABSOLUTE_TTL_MS),
        lastCredentialRequestId: requestId,
        lastCredentialProofHash: proofHash,
        lastCredentialResponse: encryptedResponse,
        lastCredentialResponseExpiresAt: new Date(now.getTime() + CREDENTIAL_RETRY_TTL_MS),
      },
    });
    if (updated.count !== 1) {
      const retry = await this.prisma.device.findFirst({ where: { id: device.id, lastCredentialRequestId: requestId, lastCredentialProofHash: proofHash, revokedAt: null } });
      if (retry?.lastCredentialResponse && retry.lastCredentialResponseExpiresAt && retry.lastCredentialResponseExpiresAt > new Date()) return decryptCredentials(retry.lastCredentialResponse, device.id, requestId);
      throw new UnauthorizedException("Legacy device credential is invalid or already upgraded");
    }
    return credentials;
  }
}
