import { prisma } from "./db-client.js";

const deviceId = process.argv[2];
if (!deviceId) throw new Error("Usage: pnpm device:revoke <device-id>");

try {
  const result = await prisma.device.updateMany({
    where: { id: deviceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  process.stdout.write(result.count === 1 ? "Device revoked\n" : "Device not found or already revoked\n");
} finally {
  await prisma.$disconnect();
}
