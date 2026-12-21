import { createHash, randomBytes } from "node:crypto";
import { prisma } from "./db-client.js";

const code = randomBytes(18).toString("base64url");
const codeHash = createHash("sha256").update(code, "utf8").digest("hex");
const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

try {
  const owner = await prisma.user.findFirst({ select: { id: true } });
  if (!owner) throw new Error("Run owner:init before creating a pairing code");
  await prisma.pairingCode.create({ data: { userId: owner.id, codeHash, expiresAt } });
  process.stdout.write(`One-time pairing code (expires in 10 minutes):\n${code}\n`);
} finally {
  await prisma.$disconnect();
}
