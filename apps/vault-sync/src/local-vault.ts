import type { NoteSnapshot, SyncOperation } from "@obsidian-sync/contracts";
import { TFile, TFolder, type App } from "obsidian";
import type { SyncApiClient } from "./api-client.js";
import type { PluginSettings } from "./settings.js";
import type { LocalNoteState } from "./sync-state.js";

export interface LocalNote {
  path: string;
  content?: string;
  contentHash: string;
  isBinary: boolean;
}

export class LocalVault {
  constructor(
    private readonly app: App,
    private readonly client: SyncApiClient,
    private readonly settings: PluginSettings,
    private readonly vaultId: string,
    private readonly renameRemoteFile: (file: TFile, newPath: string) => Promise<void>,
  ) {}

  async readLocalNotes(): Promise<LocalNote[]> {
    const files = this.app.vault.getFiles()
      .filter((file) => !isIgnoredPath(file.path))
      .sort((left, right) => left.path.localeCompare(right.path));
    const notes: LocalNote[] = [];
    for (const file of files) {
      validateLocalPath(file.path, file.extension.toLowerCase() !== "md");
      if (file.extension.toLowerCase() === "md") {
        const content = await this.app.vault.cachedRead(file);
        notes.push({ path: file.path, content, contentHash: await hashContent(content), isBinary: false });
        continue;
      }
      const buffer = await this.app.vault.readBinary(file);
      notes.push({ path: file.path, contentHash: await hashBytes(buffer), isBinary: true });
    }
    return notes;
  }

  async readBinaryPayload(note: LocalNote): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(note.path);
    if (!(file instanceof TFile)) throw new Error(`O arquivo local “${note.path}” desapareceu antes de ser colocado na fila.`);
    const bytes = await this.app.vault.readBinary(file);
    if (await hashBytes(bytes) !== note.contentHash) throw new Error(`O arquivo local “${note.path}” mudou durante a preparação da sincronização; tente sincronizar novamente.`);
    return arrayBufferToBase64(bytes);
  }

  async hasFileWithHash(path: string, expectedHash: string): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile && await hashFile(this.app, file) === expectedHash;
  }

  assertInventoryUnchanged(before: LocalNote[], after: LocalNote[]): void {
    const signature = (notes: LocalNote[]) => notes.map((note) => `${note.path}\0${note.contentHash}`).join("\n");
    if (signature(before) !== signature(after)) {
      throw new Error("O Vault local mudou durante a sincronização. Nenhuma alteração remota foi aplicada; tente sincronizar novamente.");
    }
  }

  async writeSnapshot(
    snapshot: NoteSnapshot,
    expectedCurrentHash?: string,
    known?: LocalNoteState,
    allowMissingKnown = false,
    forceOverwrite = false,
  ): Promise<void> {
    if (snapshot.isBinary) {
      await this.writeBinarySnapshot(snapshot, expectedCurrentHash, known, allowMissingKnown, forceOverwrite);
      return;
    }
    if (isIgnoredPath(snapshot.path)) throw new Error(`O servidor retornou um caminho ignorado do Vault: ${snapshot.path}.`);

    if (snapshot.deleted || snapshot.content === null) {
      const deletePath = known?.path ?? snapshot.path;
      const existing = this.app.vault.getAbstractFileByPath(deletePath);
      if (!existing) return;
      if (!(existing instanceof TFile)) throw new Error(`Há uma pasta no caminho do arquivo excluído “${deletePath}”.`);
      const currentHash = await hashContent(await this.app.vault.cachedRead(existing));
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) {
        throw new Error(`O arquivo local “${deletePath}” mudou durante a sincronização e permaneceu inalterado.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) {
        throw new Error(`O arquivo local “${deletePath}” tem alterações ainda não enviadas e permaneceu inalterado.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && !known) {
        throw new Error(`Há um arquivo local não rastreado no caminho excluído “${deletePath}”; ele permaneceu inalterado.`);
      }
      await this.app.vault.trash(existing, true);
      await this.removeEmptyParentFolders(deletePath);
      return;
    }

    const targetHash = snapshot.contentHash ?? await hashContent(snapshot.content);
    if (known && known.path !== snapshot.path) {
      const oldFile = this.app.vault.getAbstractFileByPath(known.path);
      const destination = this.app.vault.getAbstractFileByPath(snapshot.path);
      if (destination instanceof TFolder) throw new Error(`Já existe uma pasta no caminho do arquivo “${snapshot.path}”.`);
      if (destination instanceof TFile) {
        const destinationHash = await hashContent(await this.app.vault.cachedRead(destination));
        if (!oldFile && destinationHash === targetHash) return;
        if (forceOverwrite) {
          await this.app.vault.modify(destination, snapshot.content);
          return;
        }
        if (expectedCurrentHash && destinationHash === expectedCurrentHash) {
          await this.app.vault.modify(destination, snapshot.content);
          return;
        }
        throw new Error(`Já existe um arquivo local no caminho de destino “${snapshot.path}”; ele permaneceu inalterado.`);
      }
      if (oldFile instanceof TFile) {
        const oldHash = await hashContent(await this.app.vault.cachedRead(oldFile));
        if (!forceOverwrite && expectedCurrentHash && oldHash !== expectedCurrentHash) {
          throw new Error(`O arquivo local “${known.path}” mudou durante a sincronização e permaneceu inalterado.`);
        }
        if (!forceOverwrite && !expectedCurrentHash && oldHash !== known.contentHash) {
          throw new Error(`O arquivo local “${known.path}” tem alterações ainda não enviadas e permaneceu inalterado.`);
        }
        await this.ensureParentFolder(snapshot.path);
        await this.renameRemoteFile(oldFile, snapshot.path);
      } else if (!oldFile && !forceOverwrite) {
        throw new Error(`O arquivo local “${known.path}” desapareceu durante a alteração do caminho remoto e permaneceu inalterado.`);
      }
    }

    const existing = this.app.vault.getAbstractFileByPath(snapshot.path);
    if (existing instanceof TFolder) throw new Error(`Já existe uma pasta no caminho do arquivo “${snapshot.path}”.`);
    if (existing instanceof TFile) {
      const currentContent = await this.app.vault.cachedRead(existing);
      const currentHash = await hashContent(currentContent);
      if (currentHash === targetHash) return;
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) {
        throw new Error(`O arquivo local “${snapshot.path}” mudou durante a sincronização e permaneceu inalterado.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) {
        throw new Error(`O arquivo local “${snapshot.path}” tem alterações ainda não enviadas e permaneceu inalterado.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && !known) {
        throw new Error(`Já existe um arquivo local não rastreado em “${snapshot.path}”; ele permaneceu inalterado.`);
      }
      await this.app.vault.modify(existing, snapshot.content);
      return;
    }
    if (known && !allowMissingKnown) throw new Error(`O arquivo local rastreado “${known.path}” não existe e não foi recriado automaticamente.`);
    await this.ensureParentFolder(snapshot.path);
    await this.app.vault.create(snapshot.path, snapshot.content);
  }

  private async writeBinarySnapshot(
    snapshot: NoteSnapshot,
    expectedCurrentHash?: string,
    known?: LocalNoteState,
    allowMissingKnown = false,
    forceOverwrite = false,
  ): Promise<void> {
    validateLocalPath(snapshot.path, true);
    if (snapshot.deleted) {
      const deletePath = known?.path ?? snapshot.path;
      const existing = this.app.vault.getAbstractFileByPath(deletePath);
      if (!existing) return;
      if (!(existing instanceof TFile)) throw new Error(`Há uma pasta no caminho do arquivo excluído “${deletePath}”.`);
      const currentHash = await hashFile(this.app, existing);
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) throw new Error(`O arquivo local “${deletePath}” mudou durante a sincronização e permaneceu inalterado.`);
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) throw new Error(`O arquivo local “${deletePath}” tem alterações ainda não enviadas e permaneceu inalterado.`);
      if (!forceOverwrite && !expectedCurrentHash && !known) throw new Error(`Há um arquivo local não rastreado no caminho excluído “${deletePath}”; ele permaneceu inalterado.`);
      await this.app.vault.trash(existing, true);
      await this.removeEmptyParentFolders(deletePath);
      return;
    }

    const bytes = await this.client.downloadBinary(this.vaultId, snapshot.noteId, snapshot.version, this.settings.deviceToken);
    const targetHash = snapshot.contentHash ?? await hashBytes(bytes);
    if (await hashBytes(bytes) !== targetHash) throw new Error(`O arquivo baixado “${snapshot.path}” não corresponde ao hash do servidor; o cursor não avançou.`);
    if (known && known.path !== snapshot.path) {
      const oldFile = this.app.vault.getAbstractFileByPath(known.path);
      const destination = this.app.vault.getAbstractFileByPath(snapshot.path);
      if (destination instanceof TFolder) throw new Error(`Já existe uma pasta no caminho do arquivo “${snapshot.path}”.`);
      if (destination instanceof TFile) {
        if (await hashFile(this.app, destination) === targetHash) {
          if (oldFile instanceof TFile && oldFile.path !== destination.path) await this.app.vault.trash(oldFile, true);
          return;
        }
        if (!forceOverwrite) throw new Error(`Já existe um arquivo local no caminho de destino “${snapshot.path}”; ele permaneceu inalterado.`);
        await this.app.vault.modifyBinary(destination, bytes);
        if (oldFile instanceof TFile && oldFile.path !== destination.path) await this.app.vault.trash(oldFile, true);
        return;
      }
      if (oldFile instanceof TFile) {
        const oldHash = await hashFile(this.app, oldFile);
        if (!forceOverwrite && expectedCurrentHash && oldHash !== expectedCurrentHash) throw new Error(`O arquivo local “${known.path}” mudou durante a sincronização e permaneceu inalterado.`);
        if (!forceOverwrite && !expectedCurrentHash && oldHash !== known.contentHash) throw new Error(`O arquivo local “${known.path}” tem alterações ainda não enviadas e permaneceu inalterado.`);
        await this.ensureParentFolder(snapshot.path);
        await this.renameRemoteFile(oldFile, snapshot.path);
      } else if (!forceOverwrite && !allowMissingKnown) {
        throw new Error(`O arquivo local rastreado “${known.path}” não existe e permaneceu inalterado.`);
      }
    }

    const existing = this.app.vault.getAbstractFileByPath(snapshot.path);
    if (existing instanceof TFolder) throw new Error(`Já existe uma pasta no caminho do arquivo “${snapshot.path}”.`);
    if (existing instanceof TFile) {
      const currentHash = await hashFile(this.app, existing);
      if (currentHash === targetHash) return;
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) throw new Error(`O arquivo local “${snapshot.path}” mudou durante a sincronização e permaneceu inalterado.`);
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) throw new Error(`O arquivo local “${snapshot.path}” tem alterações ainda não enviadas e permaneceu inalterado.`);
      if (!forceOverwrite && !expectedCurrentHash && !known) throw new Error(`Já existe um arquivo local não rastreado em “${snapshot.path}”; ele permaneceu inalterado.`);
      await this.app.vault.modifyBinary(existing, bytes);
      return;
    }
    if (known && !allowMissingKnown) throw new Error(`O arquivo local rastreado “${known.path}” não existe e não foi recriado automaticamente.`);
    await this.ensureParentFolder(snapshot.path);
    await this.app.vault.createBinary(snapshot.path, bytes);
  }

  private async ensureParentFolder(path: string): Promise<void> {
    const segments = path.split("/");
    segments.pop();
    let parent = "";
    for (const segment of segments) {
      parent = parent ? `${parent}/${segment}` : segment;
      const existing = this.app.vault.getAbstractFileByPath(parent);
      if (existing instanceof TFolder) continue;
      if (existing) throw new Error(`Já existe um arquivo onde a pasta “${parent}” deveria ser criada.`);
      await this.app.vault.createFolder(parent);
    }
  }

  private async removeEmptyParentFolders(path: string): Promise<void> {
    const segments = path.split("/");
    segments.pop();

    while (segments.length > 0) {
      const folderPath = segments.join("/");
      const folder = this.app.vault.getAbstractFileByPath(folderPath);
      if (!(folder instanceof TFolder) || folder.children.length > 0) return;
      await this.app.vault.delete(folder, true);
      segments.pop();
    }
  }
}

export function isIgnoredPath(path: string): boolean {
  return path.split("/").some((segment) => [".obsidian", ".trash"].includes(segment.toLowerCase()));
}

export function isBinaryPath(path: string): boolean {
  return !path.toLowerCase().endsWith(".md");
}

export function validateLocalPath(path: string, isBinary = false): void {
  const segments = path.split("/");
  if (
    path !== path.normalize("NFC")
    || !path
    || path.startsWith("/")
    || path.includes("\\")
    || (!isBinary && !path.toLowerCase().endsWith(".md"))
    || new TextEncoder().encode(path).length > 1024
    || segments.some((segment) => !segment || segment === "." || segment === ".." || [".obsidian", ".trash"].includes(segment.toLowerCase()))
  ) {
    throw new Error(`O caminho local “${path}” não é compatível com a API de sincronização.`);
  }
}

export function toLocalState(note: NoteSnapshot): LocalNoteState {
  return {
    noteId: note.noteId,
    path: note.path,
    version: note.version,
    contentHash: note.contentHash,
    deleted: note.deleted,
    isBinary: note.isBinary,
  };
}

export async function hashContent(content: string): Promise<string> {
  return hashBytes(new TextEncoder().encode(content).buffer);
}

export async function hashBytes(content: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", content);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashFile(app: App, file: TFile): Promise<string> {
  return file.extension.toLowerCase() === "md"
    ? hashContent(await app.vault.cachedRead(file))
    : hashBytes(await app.vault.readBinary(file));
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let start = 0; start < bytes.length; start += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(start, start + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export async function operationHashValue(operation: SyncOperation): Promise<string> {
  if ("isBinary" in operation) {
    return operation.kind === "create" || operation.kind === "update"
      ? hashBytes(base64ToArrayBuffer(operation.contentBase64))
      : "";
  }
  return operation.kind === "create" || operation.kind === "update" ? hashContent(operation.content) : "";
}
