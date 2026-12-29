import { prisma } from "./db-client.js";
import { hashAdminPassword } from "../src/pairing/admin-password.js";

const username = process.argv[2];
if (!username) throw new Error("Usage: pnpm --filter @obsidian-sync/api admin:create <username>");
if (username !== username.trim() || username.length > 100 || username.includes(":") || /[\u0000-\u001f\u007f]/u.test(username)) {
  throw new Error("Username must be 1 to 100 characters, without surrounding whitespace, colons, or control characters.");
}

async function readHidden(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("Run admin:create in an interactive terminal so the password can be entered without echo.");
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
        if (character === "\u0003") {
          finish(new Error("Password entry cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish();
          return;
        }
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
        else if (character >= " ") value += character;
      }
    };
    input.on("data", onData);
  });
}

try {
  const owner = await prisma.user.findFirst({ select: { id: true, adminUsername: true } });
  if (!owner) throw new Error("Run owner:init before creating the administrative account.");
  if (owner.adminUsername) throw new Error("The administrative account already exists. Use admin:password-reset to set a new password.");

  const password = await readHidden("Admin password (minimum 12 characters): ");
  if (password.length < 12) throw new Error("The administrative password must contain at least 12 characters.");
  const confirmation = await readHidden("Confirm admin password: ");
  if (confirmation !== password) throw new Error("Passwords do not match.");

  await prisma.user.update({
    where: { id: owner.id },
    data: { adminUsername: username, adminPasswordHash: hashAdminPassword(password) },
  });
  process.stdout.write("Administrative account created. Keep the username and password; use admin:password-reset from the server shell if you need to replace it.\n");
} finally {
  await prisma.$disconnect();
}
