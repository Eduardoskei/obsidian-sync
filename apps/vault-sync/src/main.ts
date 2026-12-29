import { Notice, Plugin, TFile, TFolder, type TAbstractFile } from "obsidian";
import { SyncApiClient, normalizeServerUrl } from "./api-client.js";
import { DEFAULT_SETTINGS, type PluginSettings, type RemoteVault } from "./settings.js";
import { VaultSyncSettingTab } from "./settings-tab.js";
import { SyncStateStore } from "./sync-state-store.js";
import { SyncEngine } from "./sync-engine.js";
import { InitialMergeRequiredError } from "./sync-engine.js";
import { InitialMergeModal, type InitialMergeChoice } from "./initial-merge-modal.js";
import { protectPluginSettings, restorePluginSettings, type StoredPluginSettings } from "./secure-store.js";
import type { DeviceCredentials } from "./api-client.js";
import type { LocalNoteState, PendingManualResolution } from "./sync-state.js";
import type { SyncOperation } from "@obsidian-sync/contracts";

const AUTOMATIC_SYNC_DEBOUNCE_MS = 5_000;

interface LocalRenameEvent {
  vaultId: string;
  oldPath: string;
  newPath: string;
  folder: boolean;
}

export default class VaultSyncPlugin extends Plugin {
  settings: PluginSettings = { ...DEFAULT_SETTINGS };
  remoteVaults: RemoteVault[] = [];
  pairingCode = "";
  syncStatus = "Not synced yet.";
  syncState!: SyncStateStore;
  private settingTab?: VaultSyncSettingTab;
  private settingsWriteTail: Promise<void> = Promise.resolve();
  private retiredSecretIds: string[] = [];
  private renameCaptureTail: Promise<void> = Promise.resolve();
  private pendingLocalRenames: LocalRenameEvent[] = [];
  private syncInProgress = false;
  private suppressedRemoteRenames = new Set<string>();
  private automaticSyncTimer?: number;
  private automaticSyncPending = false;

  async onload(): Promise<void> {
    const saved = await this.loadData() as StoredPluginSettings | null;
    try {
      this.settings = await restorePluginSettings(this.app.secretStorage, saved, { ...DEFAULT_SETTINGS });
    } catch (error) {
      new Notice(`Vault Sync secure storage could not be opened: ${errorMessage(error)}`);
      throw error;
    }
    this.settings.syncStates ??= {};
    await this.persistSettings();
    this.syncState = new SyncStateStore(this.settings.syncStates, async (syncStates) => {
      const previous = this.settings.syncStates;
      this.settings.syncStates = syncStates;
      try {
        await this.persistSettings();
      } catch (error) {
        this.settings.syncStates = previous;
        throw error;
      }
    });
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      const rename: LocalRenameEvent = {
        vaultId: this.settings.vaultId,
        oldPath: String(oldPath),
        newPath: file.path,
        folder: file instanceof TFolder,
      };
      this.pendingLocalRenames.push(rename);
      const capture = this.renameCaptureTail.then(async () => {
        if (await this.captureLocalRename(rename)) this.removePendingLocalRename(rename);
      });
      this.renameCaptureTail = capture.catch((error) => {
        new Notice(`Could not queue the note rename: ${errorMessage(error)}`);
      });
      if (isSyncFileChange(file as TAbstractFile, String(oldPath), true)) this.scheduleAutomaticSync();
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (isSyncFileChange(file as TAbstractFile)) this.scheduleAutomaticSync();
    }));
    this.registerEvent(this.app.vault.on("create", (file) => {
      if (isSyncFileChange(file as TAbstractFile)) this.scheduleAutomaticSync();
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (isSyncFileChange(file as TAbstractFile, undefined, true)) this.scheduleAutomaticSync();
    }));
    this.register(() => {
      if (this.automaticSyncTimer !== undefined) window.clearTimeout(this.automaticSyncTimer);
    });
    this.app.workspace.onLayoutReady(() => {
      if (!this.settings.deviceToken) return;
      void (async () => {
        try {
          await this.upgradeExistingDeviceCredentials();
          if (this.settings.vaultId) await this.syncNow();
        } catch (error) {
          this.syncStatus = `Device credential upgrade failed: ${errorMessage(error)}`;
          new Notice(this.syncStatus);
          this.settingTab?.update();
        }
      })();
    });
    this.settingTab = new VaultSyncSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
  }

  async updateServerUrl(value: string): Promise<void> {
    const next = value.trim();
    if (next !== this.settings.serverUrl) {
      if (this.settings.deviceTokenSecretId) this.app.secretStorage.setSecret(this.settings.deviceTokenSecretId, "");
      if (this.settings.refreshTokenSecretId) this.app.secretStorage.setSecret(this.settings.refreshTokenSecretId, "");
      this.settings.deviceId = "";
      this.settings.deviceToken = "";
      this.settings.refreshToken = "";
      this.settings.deviceTokenSecretId = "";
      this.settings.refreshTokenSecretId = "";
      this.settings.deviceTokenExpiresAt = "";
      this.settings.refreshTokenExpiresAt = "";
      this.settings.credentialUpgradeRequestId = "";
      this.settings.refreshRequestId = "";
      this.settings.vaultId = "";
      this.remoteVaults = [];
    }
    this.settings.serverUrl = next;
    await this.persistSettings();
  }

  async pairDevice(): Promise<void> {
    try {
      const client = new SyncApiClient(normalizeServerUrl(this.settings.serverUrl));
      const paired = await client.pair(this.pairingCode, this.settings.deviceName.trim());
      this.applyDeviceCredentials(paired);
      this.settings.vaultId = "";
      this.pairingCode = "";
      await this.persistSettings();
      this.settingTab?.update();
      await this.refreshVaults();
      new Notice("Device paired with the sync server.");
    } catch (error) {
      new Notice(`Pairing failed: ${errorMessage(error)}`);
    }
  }

  async refreshVaults(): Promise<void> {
    try {
      const client = this.createApiClient();
      this.remoteVaults = await client.listVaults(this.settings.deviceToken);
      if (this.settings.vaultId && !this.remoteVaults.some((vault) => vault.id === this.settings.vaultId)) {
        this.settings.vaultId = "";
        await this.persistSettings();
      }
      this.settingTab?.update();
      new Notice(`Loaded ${this.remoteVaults.length} remote Vault${this.remoteVaults.length === 1 ? "" : "s"}.`);
    } catch (error) {
      new Notice(`Could not load Vaults: ${errorMessage(error)}`);
    }
  }

  async createRemoteVault(name: string): Promise<RemoteVault> {
    if (!this.settings.deviceToken) throw new Error("Pair this device before creating a remote Vault.");
    const client = this.createApiClient();
    const created = await client.createVault(this.settings.deviceToken, name.trim());
    if (!this.remoteVaults.some((vault) => vault.id === created.id)) {
      this.remoteVaults = [...this.remoteVaults, created];
    }
    this.settingTab?.update();
    return created;
  }

  getVaultSyncState(vaultId = this.settings.vaultId) {
    if (!vaultId) throw new Error("Select a remote Vault before accessing its sync state.");
    return this.syncState.get(vaultId);
  }

  enqueueNoteOperation(operation: SyncOperation, vaultId = this.settings.vaultId): Promise<void> {
    if (!vaultId) throw new Error("Select a remote Vault before queueing a note operation.");
    return this.syncState.enqueue(vaultId, operation);
  }

  acknowledgeNoteOperation(opId: string, notes: LocalNoteState[] = [], vaultId = this.settings.vaultId): Promise<void> {
    if (!vaultId) throw new Error("Select a remote Vault before acknowledging a note operation.");
    return this.syncState.acknowledge(vaultId, opId, notes);
  }

  checkpointPulledChanges(cursor: number, notes: LocalNoteState[], vaultId = this.settings.vaultId): Promise<void> {
    if (!vaultId) throw new Error("Select a remote Vault before checkpointing pulled changes.");
    return this.syncState.checkpointPull(vaultId, cursor, notes);
  }

  async syncNow(): Promise<void> {
    if (this.syncInProgress) return;
    if (!this.settings.vaultId || !this.settings.deviceToken) {
      new Notice("Pair this device and select a remote Vault before syncing.");
      return;
    }
    this.syncInProgress = true;
    this.syncStatus = "Syncing…";
    this.settingTab?.update();
    try {
      try {
        await this.renameCaptureTail;
        await this.capturePendingLocalRenames();
        await this.createSyncEngine().sync();
      } catch (error) {
        if (!(error instanceof InitialMergeRequiredError)) throw error;
        const choice = await this.askInitialMerge(error);
        if (choice === "cancel") {
          this.syncStatus = "Merge canceled. Both Vaults were left unchanged.";
          new Notice(this.syncStatus);
          return;
        }
        await this.createSyncEngine(true).sync();
      }
    } catch (error) {
      this.syncStatus = `Sync failed: ${errorMessage(error)}`;
      new Notice(this.syncStatus);
    } finally {
      this.syncInProgress = false;
      this.settingTab?.update();
      if (this.automaticSyncPending && this.automaticSyncTimer === undefined) {
        this.automaticSyncPending = false;
        this.scheduleAutomaticSync(0);
      }
    }
  }

  async setAutomaticSync(enabled: boolean): Promise<void> {
    const previous = this.settings.automaticSync;
    this.settings.automaticSync = enabled;
    try {
      await this.persistSettings();
    } catch (error) {
      this.settings.automaticSync = previous;
      this.settingTab?.update();
      throw error;
    }
    if (!enabled) {
      if (this.automaticSyncTimer !== undefined) window.clearTimeout(this.automaticSyncTimer);
      this.automaticSyncTimer = undefined;
      this.automaticSyncPending = false;
    }
    this.settingTab?.update();
  }

  getPendingManualResolutions(): Array<{ opId: string; conflict: PendingManualResolution }> {
    if (!this.settings.vaultId) return [];
    const state = this.syncState.get(this.settings.vaultId);
    return Object.entries(state.manualResolutions).map(([opId, conflict]) => ({ opId, conflict }));
  }

  async resolveManualConflict(opId: string, choice: "server" | "local"): Promise<void> {
    if (this.syncInProgress) return;
    if (!this.settings.vaultId) return;
    this.syncInProgress = true;
    this.syncStatus = "Resolving conflict…";
    this.settingTab?.update();
    try {
      const engine = this.createSyncEngine();
      if (choice === "server") await engine.keepServerVersion(opId);
      else await engine.retryLocalVersion(opId);
      this.syncStatus = choice === "server" ? "Kept the server version." : "Queued a retry using the latest server version.";
      new Notice(this.syncStatus);
    } catch (error) {
      this.syncStatus = `Conflict resolution failed: ${errorMessage(error)}`;
      new Notice(this.syncStatus);
      return;
    } finally {
      this.syncInProgress = false;
      this.settingTab?.update();
    }
    await this.syncNow();
  }

  private persistSettings(): Promise<void> {
    const write = this.settingsWriteTail.then(async () => {
      await this.saveData(await protectPluginSettings(this.app.secretStorage, this.settings));
      for (const secretId of this.retiredSecretIds.splice(0)) this.app.secretStorage.setSecret(secretId, "");
    });
    this.settingsWriteTail = write.catch(() => undefined);
    return write;
  }

  private createApiClient(): SyncApiClient {
    return new SyncApiClient(normalizeServerUrl(this.settings.serverUrl), this.settings.deviceId && this.settings.refreshToken
      ? {
          deviceId: this.settings.deviceId,
          refreshToken: this.settings.refreshToken,
          refreshRequestId: this.settings.refreshRequestId,
          onRefreshRequestId: async (requestId) => {
            this.settings.refreshRequestId = requestId;
            await this.persistSettings();
          },
          onRefresh: async (credentials) => {
            this.applyDeviceCredentials(credentials);
            await this.persistSettings();
          },
        }
      : undefined);
  }

  private applyDeviceCredentials(credentials: DeviceCredentials): void {
    if (this.settings.deviceTokenSecretId) this.retiredSecretIds.push(this.settings.deviceTokenSecretId);
    if (this.settings.refreshTokenSecretId) this.retiredSecretIds.push(this.settings.refreshTokenSecretId);
    this.settings.deviceTokenSecretId = "";
    this.settings.refreshTokenSecretId = "";
    this.settings.deviceId = credentials.deviceId;
    this.settings.deviceToken = credentials.deviceToken;
    this.settings.refreshToken = credentials.refreshToken;
    this.settings.deviceTokenExpiresAt = credentials.expiresAt;
    this.settings.refreshTokenExpiresAt = credentials.refreshExpiresAt;
    this.settings.credentialUpgradeRequestId = "";
    this.settings.refreshRequestId = "";
  }

  private async upgradeExistingDeviceCredentials(): Promise<void> {
    if (!this.settings.deviceToken || this.settings.refreshToken) return;
    this.settings.credentialUpgradeRequestId ||= crypto.randomUUID();
    await this.persistSettings();
    const client = this.createApiClient();
    const credentials = await client.upgradeLegacyToken(this.settings.deviceToken, this.settings.credentialUpgradeRequestId);
    this.applyDeviceCredentials(credentials);
    await this.persistSettings();
    new Notice("Device credentials were securely upgraded.");
  }

  private scheduleAutomaticSync(delay = AUTOMATIC_SYNC_DEBOUNCE_MS): void {
    if (!this.settings.automaticSync || !this.settings.deviceToken || !this.settings.vaultId) return;
    if (this.automaticSyncTimer !== undefined) window.clearTimeout(this.automaticSyncTimer);
    this.automaticSyncTimer = window.setTimeout(() => {
      this.automaticSyncTimer = undefined;
      if (!this.settings.automaticSync || !this.settings.deviceToken || !this.settings.vaultId) return;
      if (this.syncInProgress) {
        this.automaticSyncPending = true;
        return;
      }
      void this.renameCaptureTail.then(() => this.syncNow());
    }, delay);
  }

  private async capturePendingLocalRenames(): Promise<void> {
    for (const rename of [...this.pendingLocalRenames]) {
      await this.captureLocalRename(rename);
      this.removePendingLocalRename(rename);
    }
  }

  private removePendingLocalRename(rename: LocalRenameEvent): void {
    const index = this.pendingLocalRenames.indexOf(rename);
    if (index >= 0) this.pendingLocalRenames.splice(index, 1);
  }

  private async captureLocalRename(rename: LocalRenameEvent): Promise<boolean> {
    const key = `${rename.oldPath}\0${rename.newPath}`;
    if (this.suppressedRemoteRenames.delete(key)) return true;
    const { vaultId, oldPath, newPath } = rename;
    if (!vaultId || isIgnoredPath(oldPath) || isIgnoredPath(newPath)) return true;

    const state = this.syncState.get(vaultId);
    const currentPaths = new Map<string, string>();
    for (const note of Object.values(state.notes)) {
      if (note.deleted) continue;
      currentPaths.set(note.noteId, state.pendingRenames[note.noteId]?.newPath ?? note.path);
    }
    for (const operation of state.outbox) {
      if (operation.kind === "create" && !currentPaths.has(operation.noteId)) {
        currentPaths.set(operation.noteId, operation.path);
      }
    }

    const affected = [...currentPaths.entries()].filter(([, path]) => rename.folder
      ? path.startsWith(`${oldPath}/`)
      : path === oldPath);
    for (const [noteId, oldNotePath] of affected) {
      const newNotePath = rename.folder
        ? `${newPath}${oldNotePath.slice(oldPath.length)}`
        : newPath;
      await this.syncState.recordRename(vaultId, noteId, oldNotePath, newNotePath);
    }
    return affected.length > 0;
  }

  private async renameRemoteFile(file: TFile, newPath: string): Promise<void> {
    const oldPath = file.path;
    const key = `${oldPath}\0${newPath}`;
    this.suppressedRemoteRenames.add(key);
    try {
      await this.app.fileManager.renameFile(file, newPath);
    } finally {
      window.setTimeout(() => this.suppressedRemoteRenames.delete(key), 1000);
    }
  }

  private createSyncEngine(allowInitialMerge = false): SyncEngine {
    if (!this.settings.vaultId) throw new Error("Select a remote Vault before syncing.");
    const client = this.createApiClient();
    return new SyncEngine(
      this.app,
      this.settings,
      this.syncState,
      client,
      this.settings.vaultId,
      (message) => { this.syncStatus = message; new Notice(message); },
      (file, newPath) => this.renameRemoteFile(file, newPath),
      allowInitialMerge,
    );
  }

  private askInitialMerge(error: InitialMergeRequiredError): Promise<InitialMergeChoice> {
    return new Promise((resolve) => new InitialMergeModal(this.app, error.summary, resolve).open());
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected error.";
}

function isIgnoredPath(path: string): boolean {
  return path.split("/").some((segment) => [".obsidian", ".trash"].includes(segment.toLowerCase()));
}

function isSyncFileChange(file: TAbstractFile, oldPath?: string, includeFolders = false): boolean {
  if (isIgnoredPath(file.path) || (oldPath !== undefined && isIgnoredPath(oldPath))) return false;
  if (file instanceof TFolder) return includeFolders;
  return file instanceof TFile;
}
