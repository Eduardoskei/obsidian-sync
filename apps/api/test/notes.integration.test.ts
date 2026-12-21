import "dotenv/config";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../src/prisma/prisma.service.js";

type Fixture = {
  userId: string;
  deviceId: string;
  deviceToken: string;
  vaultId: string;
};

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

describe("note sync HTTP integration", () => {
  let prisma: PrismaService;
  let baseUrl: string;
  let apiProcess: ChildProcess;
  let apiLogs = "";
  const fixtures: Fixture[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    apiProcess = spawn(process.execPath, ["dist/main.js"], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    apiProcess.stdout?.on("data", (chunk: Buffer) => { apiLogs += chunk.toString(); });
    apiProcess.stderr?.on("data", (chunk: Buffer) => { apiLogs += chunk.toString(); });

    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (apiProcess.exitCode !== null) throw new Error(`API process exited before startup:\n${apiLogs}`);
      try {
        if ((await fetch(`${baseUrl}/health/live`)).ok) return;
      } catch {
        // Wait for the child server to finish booting.
      }
      await delay(100);
    }
    throw new Error(`API process did not become ready:\n${apiLogs}`);
  }, 30_000);

  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) {
      await prisma.vault.deleteMany({ where: { id: fixture.vaultId } });
      await prisma.user.deleteMany({ where: { id: fixture.userId } });
    }
  });

  afterAll(async () => {
    if (apiProcess && apiProcess.exitCode === null) {
      apiProcess.kill("SIGTERM");
      await Promise.race([
        new Promise<void>((resolve) => apiProcess.once("exit", () => resolve())),
        delay(2_000),
      ]);
    }
    await prisma?.$disconnect();
  });

  async function freePort(): Promise<number> {
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Could not allocate a local TCP port");
    const port = address.port;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    return port;
  }

  async function createFixture(): Promise<Fixture> {
    const user = await prisma.user.create({ data: {}, select: { id: true } });
    const deviceToken = randomBytes(32).toString("base64url");
    const device = await prisma.device.create({
      data: { userId: user.id, name: "Integration Device", tokenHash: sha256(deviceToken) },
      select: { id: true },
    });
    const vault = await prisma.vault.create({ data: { userId: user.id, name: `Integration ${randomUUID()}` }, select: { id: true } });
    const fixture = { userId: user.id, deviceId: device.id, deviceToken, vaultId: vault.id };
    fixtures.push(fixture);
    return fixture;
  }

  async function request(fixture: Fixture, path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${fixture.deviceToken}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    });
  }

  async function push(fixture: Fixture, operation: Record<string, unknown>): Promise<{ response: Response; body: any }> {
    const response = await request(fixture, `/v1/vaults/${fixture.vaultId}/notes/push`, {
      method: "POST",
      body: JSON.stringify(operation),
    });
    if (response.status >= 500) throw new Error(`API returned ${response.status}:\n${apiLogs}`);
    return { response, body: await response.json() };
  }

  it("persists idempotent results, preserves a stale edit, and pages changes by cursor", async () => {
    const fixture = await createFixture();
    const noteId = randomUUID();
    const create = {
      opId: randomUUID(), noteId, kind: "create", baseVersion: null,
      path: "Ideas/Sync.md", content: "initial content",
    };

    const first = await push(fixture, create);
    expect(first.response.status).toBe(201);
    expect(first.body).toMatchObject({ status: "applied", note: { noteId, version: 1, contentHash: sha256("initial content") } });

    const retry = await push(fixture, { ...create, content: "changed retry payload" });
    expect(retry.response.status).toBe(201);
    expect(retry.body).toEqual(first.body);

    const update = await push(fixture, {
      opId: randomUUID(), noteId, kind: "update", baseVersion: 1, content: "current content",
    });
    expect(update.body).toMatchObject({ status: "applied", note: { version: 2, content: "current content" } });

    const staleOpId = randomUUID();
    const stale = await push(fixture, {
      opId: staleOpId, noteId, kind: "update", baseVersion: 1, content: "offline edit to preserve",
    });
    expect(stale.body).toMatchObject({ status: "conflict-preserved", note: { version: 2 }, conflictNoteId: expect.any(String) });
    const staleRetry = await push(fixture, {
      opId: staleOpId,
      noteId, kind: "update", baseVersion: 1, content: "offline edit to preserve",
    });
    expect(staleRetry.body).toEqual(stale.body);

    const firstPage = await request(fixture, `/v1/vaults/${fixture.vaultId}/notes/pull?afterCursor=0&limit=2`);
    expect(firstPage.status).toBe(200);
    expect(await firstPage.json()).toMatchObject({ upperBound: 3, nextCursor: 2, hasMore: true, changes: [{ cursor: 1 }, { cursor: 2 }] });

    const lastPage = await request(fixture, `/v1/vaults/${fixture.vaultId}/notes/pull?afterCursor=2&limit=250`);
    expect(await lastPage.json()).toMatchObject({
      upperBound: 3, nextCursor: 3, hasMore: false,
      changes: [{ cursor: 3, kind: "conflict-copy", note: { content: "offline edit to preserve" } }],
    });

    const stored = await prisma.note.findUniqueOrThrow({ where: { id: noteId } });
    expect(stored).toMatchObject({ content: "current content", version: 2, deletedAt: null });
    expect(await prisma.operationReceipt.count({ where: { deviceId: fixture.deviceId } })).toBe(3);
  });

  it("preserves a create whose path already exists as a conflict copy", async () => {
    const fixture = await createFixture();
    const originalId = randomUUID();
    const conflictingId = randomUUID();
    const original = await push(fixture, {
      opId: randomUUID(), noteId: originalId, kind: "create", baseVersion: null,
      path: "Same.md", content: "canonical",
    });
    const conflicting = await push(fixture, {
      opId: randomUUID(), noteId: conflictingId, kind: "create", baseVersion: null,
      path: "Same.md", content: "preserve me",
    });

    expect(original.body.status).toBe("applied");
    expect(conflicting.body).toMatchObject({ status: "conflict-preserved", conflictNoteId: expect.any(String) });
    expect(conflicting.body.conflictNoteId).not.toBe(conflictingId);
    expect(await prisma.note.findUniqueOrThrow({ where: { id: originalId } })).toMatchObject({ content: "canonical", path: "Same.md" });
    expect(await prisma.note.findUniqueOrThrow({ where: { id: conflicting.body.conflictNoteId } })).toMatchObject({ content: "preserve me" });
  });

  it("keeps deletes as tombstones and treats a repeated delete as already deleted", async () => {
    const fixture = await createFixture();
    const noteId = randomUUID();
    await push(fixture, {
      opId: randomUUID(), noteId, kind: "create", baseVersion: null,
      path: "Delete.md", content: "remove me",
    });

    const deleted = await push(fixture, { opId: randomUUID(), noteId, kind: "delete", baseVersion: 1 });
    expect(deleted.body).toMatchObject({ status: "applied", note: { deleted: true, content: null, version: 2 } });
    const repeated = await push(fixture, { opId: randomUUID(), noteId, kind: "delete", baseVersion: 1 });
    expect(repeated.body).toMatchObject({ status: "already-deleted", note: { deleted: true, version: 2 } });

    const editAfterDelete = await push(fixture, {
      opId: randomUUID(), noteId, kind: "update", baseVersion: 2, content: "edit to preserve after deletion",
    });
    expect(editAfterDelete.body).toMatchObject({ status: "conflict-preserved", conflictNoteId: expect.any(String) });
    expect(await prisma.note.findUniqueOrThrow({ where: { id: editAfterDelete.body.conflictNoteId } })).toMatchObject({ content: "edit to preserve after deletion" });

    const changes = await prisma.syncChange.findMany({ where: { vaultId: fixture.vaultId }, orderBy: { cursor: "asc" } });
    expect(changes.map(({ cursor }) => Number(cursor))).toEqual([1, 2, 3]);
  });

  it("serializes concurrent operations into a contiguous cursor stream", async () => {
    const fixture = await createFixture();
    const repeated = {
      opId: randomUUID(), noteId: randomUUID(), kind: "create", baseVersion: null,
      path: "Concurrent.md", content: "one receipt",
    };
    const sameOperation = await Promise.all([push(fixture, repeated), push(fixture, repeated)]);
    expect(sameOperation[1].body).toEqual(sameOperation[0].body);

    const distinctOperations = Array.from({ length: 3 }, (_, index) => ({
      opId: randomUUID(), noteId: randomUUID(), kind: "create", baseVersion: null,
      path: `Concurrent-${index}.md`, content: `note ${index}`,
    }));
    const distinctResults = await Promise.all(distinctOperations.map((operation) => push(fixture, operation)));
    expect(distinctResults.map(({ response }) => response.status)).toEqual([201, 201, 201]);

    const changes = await prisma.syncChange.findMany({ where: { vaultId: fixture.vaultId }, orderBy: { cursor: "asc" } });
    expect(changes.map(({ cursor }) => Number(cursor))).toEqual([1, 2, 3, 4]);
    expect(await prisma.operationReceipt.count({ where: { deviceId: fixture.deviceId } })).toBe(4);
  });

  it("returns durable manual-resolution results for stale rename and delete", async () => {
    const fixture = await createFixture();
    const noteId = randomUUID();
    await push(fixture, {
      opId: randomUUID(), noteId, kind: "create", baseVersion: null,
      path: "Canonical.md", content: "version one",
    });
    await push(fixture, {
      opId: randomUUID(), noteId, kind: "update", baseVersion: 1, content: "version two",
    });

    const renameOpId = randomUUID();
    const staleRename = await push(fixture, {
      opId: renameOpId, noteId, kind: "rename", baseVersion: 1, path: "Attempted.md",
    });
    expect(staleRename.body).toMatchObject({
      status: "manual-resolution", attemptedPath: "Attempted.md", note: { path: "Canonical.md", version: 2 },
    });
    const renameRetry = await push(fixture, {
      opId: renameOpId, noteId, kind: "rename", baseVersion: 1, path: "Attempted.md",
    });
    expect(renameRetry.body).toEqual(staleRename.body);

    const staleDelete = await push(fixture, {
      opId: randomUUID(), noteId, kind: "delete", baseVersion: 1,
    });
    expect(staleDelete.body).toMatchObject({ status: "manual-resolution", note: { path: "Canonical.md", version: 2, deleted: false } });
    expect(await prisma.note.findUniqueOrThrow({ where: { id: noteId } })).toMatchObject({ path: "Canonical.md", content: "version two", version: 2, deletedAt: null });
    expect(await prisma.syncChange.count({ where: { vaultId: fixture.vaultId } })).toBe(2);
  });

  it("rejects unsafe paths and hides Vaults owned by another user", async () => {
    const fixture = await createFixture();
    const unsafe = await push(fixture, {
      opId: randomUUID(), noteId: randomUUID(), kind: "create", baseVersion: null,
      path: "../outside.md", content: "not allowed",
    });
    expect(unsafe.response.status).toBe(400);

    const invalidToken = await request(fixture, `/v1/vaults/${fixture.vaultId}/notes/pull?afterCursor=0`, {
      headers: { authorization: "Bearer invalid-token" },
    });
    expect(invalidToken.status).toBe(401);

    const other = await createFixture();
    const inaccessible = await request(fixture, `/v1/vaults/${other.vaultId}/notes/pull?afterCursor=0`);
    expect(inaccessible.status).toBe(404);

    await prisma.device.update({ where: { id: fixture.deviceId }, data: { revokedAt: new Date() } });
    const revokedToken = await request(fixture, `/v1/vaults/${fixture.vaultId}/notes/pull?afterCursor=0`);
    expect(revokedToken.status).toBe(401);
  });
});
