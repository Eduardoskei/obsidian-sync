import { prisma } from "./db-client.js";
import { hashAdminPassword } from "../src/pairing/admin-password.js";

async function readHidden(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("Run admin:password-reset in an interactive terminal so the password can be entered without echo.");
  }
  process.stdout.write(prompt);
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = (error?: Error) => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string | Buffer) => {
      for (const character of String(chunk)) {
        if (character === "\u0003") return finish(new Error("Password entry cancelled."));
        if (character === "\r" || character === "\n") return finish();
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
        else if (character >= " ") value += character;
      }
    };
    input.on("data", onData);
  });
}

try {
  const owner = await prisma.user.findFirst({ where: { adminUsername: { not: null } }, select: { id: true } });
  if (!owner) throw new Error("No administrative account exists. Run admin:create first.");

  const password = await readHidden("New admin password (minimum 12 characters): ");
  if (password.length < 12) throw new Error("The administrative password must contain at least 12 characters.");
  const confirmation = await readHidden("Confirm new admin password: ");
  if (confirmation !== password) throw new Error("Passwords do not match.");

  await prisma.$transaction([
    prisma.user.update({ where: { id: owner.id }, data: { adminPasswordHash: hashAdminPassword(password) } }),
    prisma.adminAuthState.deleteMany({ where: { userId: owner.id } }),
    prisma.pairingCode.updateMany({ where: { userId: owner.id, consumedAt: null }, data: { consumedAt: new Date() } }),
  ]);
  process.stdout.write("Administrative password reset. Unused pairing codes were invalidated.\n");
} finally {
  await prisma.$disconnect();
}
