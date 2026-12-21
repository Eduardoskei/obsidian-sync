import { Notice, Plugin } from "obsidian";
import { SyncApiClient, normalizeServerUrl } from "./api-client.js";
import { DEFAULT_SETTINGS, type PluginSettings, type RemoteVault } from "./settings.js";
import { VaultSyncSettingTab } from "./settings-tab.js";

export default class VaultSyncPlugin extends Plugin {
  settings: PluginSettings = { ...DEFAULT_SETTINGS };
  remoteVaults: RemoteVault[] = [];
  pairingCode = "";
  private settingTab?: VaultSyncSettingTab;

  async onload(): Promise<void> {
    const saved = await this.loadData() as Partial<PluginSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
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
    await this.saveData(this.settings);
  }

  async pairDevice(): Promise<void> {
    try {
      const client = new SyncApiClient(normalizeServerUrl(this.settings.serverUrl));
      const paired = await client.pair(this.pairingCode, this.settings.deviceName.trim());
      this.settings.deviceId = paired.deviceId;
      this.settings.deviceToken = paired.deviceToken;
      this.settings.vaultId = "";
      this.pairingCode = "";
      await this.saveData(this.settings);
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
        await this.saveData(this.settings);
      }
      this.settingTab?.update();
      new Notice(`Loaded ${this.remoteVaults.length} remote Vault${this.remoteVaults.length === 1 ? "" : "s"}.`);
    } catch (error) {
      new Notice(`Could not load Vaults: ${errorMessage(error)}`);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected error.";
}
