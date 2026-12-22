import { Notice, Plugin } from "obsidian";
import { SyncApiClient, normalizeServerUrl } from "./api-client.js";
import { DEFAULT_SETTINGS, type PluginSettings, type RemoteVault } from "./settings.js";
import { VaultSyncSettingTab } from "./settings-tab.js";
import { SyncStateStore } from "./sync-state-store.js";
import { SyncEngine } from "./sync-engine.js";
import type { LocalNoteState } from "./sync-state.js";
import type { NoteOperation } from "@obsidian-sync/contracts";

export default class VaultSyncPlugin extends Plugin {
  settings: PluginSettings = { ...DEFAULT_SETTINGS };
  remoteVaults: RemoteVault[] = [];
  pairingCode = "";
  syncStatus = "Not synced yet.";
  syncState!: SyncStateStore;
  private settingTab?: VaultSyncSettingTab;
  private settingsWriteTail: Promise<void> = Promise.resolve();
  private syncInProgress = false;

  async onload(): Promise<void> {
    const saved = await this.loadData() as Partial<PluginSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
    this.settings.syncStates ??= {};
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
    this.settingTab = new VaultSyncSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
  }

  async updateServerUrl(value: string): Promise<void> {
    const next = value.trim();
    if (next !== this.settings.serverUrl) {
      this.settings.deviceId = "";
      this.settings.deviceToken = "";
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
      this.settings.deviceId = paired.deviceId;
      this.settings.deviceToken = paired.deviceToken;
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
      const client = new SyncApiClient(normalizeServerUrl(this.settings.serverUrl));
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

  getVaultSyncState(vaultId = this.settings.vaultId) {
    if (!vaultId) throw new Error("Select a remote Vault before accessing its sync state.");
    return this.syncState.get(vaultId);
  }

  enqueueNoteOperation(operation: NoteOperation, vaultId = this.settings.vaultId): Promise<void> {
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
      const client = new SyncApiClient(normalizeServerUrl(this.settings.serverUrl));
      const engine = new SyncEngine(
        this.app,
        this.settings,
        this.syncState,
        client,
        this.settings.vaultId,
        (message) => { this.syncStatus = message; new Notice(message); },
      );
      await engine.sync();
    } catch (error) {
      this.syncStatus = `Sync failed: ${errorMessage(error)}`;
      new Notice(this.syncStatus);
    } finally {
      this.syncInProgress = false;
      this.settingTab?.update();
    }
  }

  private persistSettings(): Promise<void> {
    const write = this.settingsWriteTail.then(() => this.saveData(this.settings));
    this.settingsWriteTail = write.catch(() => undefined);
    return write;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected error.";
}
