import { createHash, randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { NoteSnapshot, OperationResult, PullPage } from "@obsidian-sync/contracts";
import { Prisma } from "../generated/prisma/client.js";
import { decideOperation } from "@obsidian-sync/sync-core";
import type { AuthenticatedDevice } from "../devices/device-auth.guard.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { PullNotesQueryDto, PushNoteDto } from "./notes.dto.js";

const MAX_CONTENT_BYTES = 2 * 1024 * 1024;
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 250;

type DbNote = {
  id: string; path: string; content: string | null; version: number;
  contentHash: string | null; deletedAt: Date | null;
};

function hash(content: string | null): string | null {
  return content === null ? null : createHash("sha256").update(content, "utf8").digest("hex");
}

function snapshot(note: DbNote): NoteSnapshot {
  return { noteId: note.id, path: note.path, content: note.content, version: note.version, deleted: note.deletedAt !== null, contentHash: note.contentHash };
}

function normalizePath(path: string): string {
  const normalized = path.normalize("NFC").replace(/\//g, "/");
  const segments = normalized.split("/");
  if (!normalized || normalized.startsWith("/") || normalized.includes("\\") || segments.some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".obsidian")) {
    throw new BadRequestException("path must be a safe Vault-relative Markdown path");
  }
  if (Buffer.byteLength(normalized, "utf8") > 1024) throw new BadRequestException("path exceeds 1024 UTF-8 bytes");
  return normalized;
}

function conflictPath(path: string, deviceName: string, operationId: string, when: Date, suffix = 0): string {
  const slash = path.lastIndexOf("/");
  const directory = slash < 0 ? "" : path.slice(0, slash + 1);
  const leaf = slash < 0 ? path : path.slice(slash + 1);
  const dot = leaf.lastIndexOf(".");
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
  const extension = dot > 0 ? leaf.slice(dot) : ".md";
  const safeDevice = deviceName.normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "device";
  const stamp = when.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const counter = suffix ? ` ${suffix}` : "";
  const candidate = `${directory}${stem} (conflict from ${safeDevice} ${stamp} ${operationId.slice(0, 8)}${counter})${extension}`;
  return candidate.normalize("NFC");
}

@Injectable()
export class NotesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async push(device: AuthenticatedDevice, vaultId: string, input: PushNoteDto): Promise<OperationResult> {
    if (input.kind === "create" && input.baseVersion !== null) throw new BadRequestException("create operations require baseVersion: null");
    if (input.kind !== "create" && (!Number.isInteger(input.baseVersion) || (input.baseVersion ?? 0) < 1)) throw new BadRequestException("baseVersion must be a positive integer");
    if ((input.kind === "create" || input.kind === "rename") && input.path !== undefined) input.path = normalizePath(input.path);
    if ((input.kind === "create" || input.kind === "update") && input.content !== undefined && Buffer.byteLength(input.content, "utf8") > MAX_CONTENT_BYTES) throw new BadRequestException("content exceeds 2 MiB UTF-8");

    return this.prisma.$transaction(async (tx) => {
      // Serialize retries across all Vaults before consulting the global receipt key.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${device.id}:${input.opId}`}, 0))`;
      const vault = await tx.vault.findFirst({ where: { id: vaultId, userId: device.userId }, select: { id: true } });
      if (!vault) throw new NotFoundException("Vault not found");
      const prior = await tx.operationReceipt.findUnique({ where: { deviceId_operationId: { deviceId: device.id, operationId: input.opId } } });
      if (prior) {
        if (prior.vaultId !== vaultId) throw new ConflictException("opId was already used for another Vault");
        return prior.result as unknown as OperationResult;
      }

      // Serializing on the Vault row makes committed cursor order match visibility order.
      await tx.$queryRaw`SELECT id FROM vaults WHERE id = ${vaultId}::uuid FOR UPDATE`;
      const currentRow = await tx.note.findUnique({ where: { id: input.noteId }, select: { id: true, vaultId: true, path: true, content: true, version: true, contentHash: true, deletedAt: true } });
      const current = currentRow ? snapshot(currentRow) : null;
      if ((!currentRow || currentRow.vaultId !== vaultId) && input.kind !== "create") throw new NotFoundException("Note not found in this Vault");
      const operation = {
        ...input,
        deviceId: device.id,
        ...(input.path ? { path: input.path } : {}),
      } as Parameters<typeof decideOperation>[1];
      const decision = decideOperation(current, operation, randomUUID());
      let result: OperationResult = decision;
      const now = new Date();
      const writeChange = async (note: NoteSnapshot, kind: string, operationId: string) => {
        const updatedVault = await tx.vault.update({ where: { id: vaultId }, data: { nextCursor: { increment: 1 } }, select: { nextCursor: true } });
        const cursor = Number(updatedVault.nextCursor);
        if (!Number.isSafeInteger(cursor)) throw new Error("Vault cursor exceeded JavaScript safe integer range");
        await tx.syncChange.create({ data: { vaultId, cursor: updatedVault.nextCursor, operationId, sourceDeviceId: device.id, noteId: note.noteId, kind, snapshot: note as unknown as Prisma.InputJsonValue } });
      };

      if (decision.status === "conflict-preserved" && input.kind === "update") {
        const deviceName = (await tx.device.findUnique({ where: { id: device.id }, select: { name: true } }))?.name ?? "device";
        let path = conflictPath(current!.path, deviceName, input.opId, now);
        let suffix = 0;
        while (await tx.note.findFirst({ where: { vaultId, path, deletedAt: null }, select: { id: true } })) {
          path = conflictPath(current!.path, deviceName, input.opId, now, ++suffix);
        }
        const conflictNote: NoteSnapshot = {
          noteId: decision.conflictNoteId,
          path,
          content: input.content!,
          version: 1,
          deleted: false,
          contentHash: hash(input.content!),
        };
        await tx.note.create({ data: { id: conflictNote.noteId, vaultId, path, content: conflictNote.content, version: 1, contentHash: conflictNote.contentHash } });
        await writeChange(conflictNote, "conflict-copy", input.opId);
      }

      if (decision.status === "applied") {
        const note = { ...decision.note, contentHash: hash(decision.note.content) };
        const collision = await tx.note.findFirst({ where: { vaultId, path: note.path, deletedAt: null, id: { not: note.noteId } }, select: { id: true } });
        if (collision && input.kind === "create") {
          const conflictNoteId = randomUUID();
          const deviceName = (await tx.device.findUnique({ where: { id: device.id }, select: { name: true } }))?.name ?? "device";
          let candidate = conflictPath(note.path, deviceName, input.opId, now);
          let suffix = 0;
          while (await tx.note.findFirst({ where: { vaultId, path: candidate, deletedAt: null }, select: { id: true } })) candidate = conflictPath(note.path, deviceName, input.opId, now, ++suffix);
          const copy: NoteSnapshot = { ...note, noteId: conflictNoteId, path: candidate };
          await tx.note.create({ data: { id: copy.noteId, vaultId, path: copy.path, content: copy.content, version: 1, contentHash: copy.contentHash } });
          await writeChange(copy, "conflict-copy", input.opId);
          result = { status: "conflict-preserved", note: current, conflictNoteId };
        } else if (collision) {
          result = { status: "manual-resolution", note: current, ...(input.kind === "rename" ? { attemptedPath: note.path } : {}) };
        } else {
          await tx.note.upsert({
            where: { id: note.noteId },
            create: { id: note.noteId, vaultId, path: note.path, content: note.content, version: note.version, contentHash: note.contentHash, deletedAt: note.deleted ? now : null },
            update: { path: note.path, content: note.content, version: note.version, contentHash: note.contentHash, deletedAt: note.deleted ? now : null },
          });
          await writeChange(note, input.kind, input.opId);
          result = { status: "applied", note };
        }
      }

      await tx.operationReceipt.create({ data: { deviceId: device.id, vaultId, operationId: input.opId, result: result as unknown as Prisma.InputJsonValue } });
      return result;
    });
  }

  async pull(device: AuthenticatedDevice, vaultId: string, query: PullNotesQueryDto): Promise<PullPage> {
    const vault = await this.prisma.vault.findFirst({ where: { id: vaultId, userId: device.userId }, select: { nextCursor: true } });
    if (!vault) throw new NotFoundException("Vault not found");
    const upperBound = Number(vault.nextCursor);
    if (!Number.isSafeInteger(upperBound)) throw new Error("Vault cursor exceeded JavaScript safe integer range");
    if (query.afterCursor > upperBound) throw new BadRequestException("afterCursor exceeds the current Vault cursor");
    const limit = Math.min(query.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    const rows = await this.prisma.syncChange.findMany({
      where: { vaultId, cursor: { gt: BigInt(query.afterCursor), lte: vault.nextCursor } },
      orderBy: { cursor: "asc" }, take: limit,
    });
    const changes = rows.map((row) => ({ cursor: Number(row.cursor), opId: row.operationId, noteId: row.noteId, kind: row.kind as "create" | "update" | "rename" | "delete" | "conflict-copy", note: row.snapshot as unknown as NoteSnapshot }));
    const nextCursor = changes.length ? changes.at(-1)!.cursor : upperBound;
    return { upperBound, nextCursor, changes, hasMore: nextCursor < upperBound };
  }
}
