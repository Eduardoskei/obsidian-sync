import { prisma } from "./db-client.js";

try {
  const existing = await prisma.user.findFirst({ select: { id: true } });
  const owner = existing ?? (await prisma.user.create({ data: {}, select: { id: true } }));
  process.stdout.write(`Personal owner ready: ${owner.id}\n`);
} finally {
  await prisma.$disconnect();
}
