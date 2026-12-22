import { PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
import { normalizeServerUrl } from "./api-client.js";
import type VaultSyncPlugin from "./main.js";
import type { PluginSettings } from "./settings.js";

export class VaultSyncSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: VaultSyncPlugin) {
    super(app, plugin);
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "serverUrl") {
      await this.plugin.updateServerUrl(String(value));
      return;
    }
    await super.setControlValue(key, value);
  }

  getSettingDefinitions(): SettingDefinitionItem<keyof PluginSettings & string>[] {
    const vaultOptions = Object.fromEntries(this.plugin.remoteVaults.map((vault) => [vault.id, vault.name]));
    if (this.plugin.settings.vaultId && !(this.plugin.settings.vaultId in vaultOptions)) {
      vaultOptions[this.plugin.settings.vaultId] = "Selected Vault (refresh to update)";
    }

    return [
      {
        type: "group" as const,
        heading: "Connection",
        items: [
          {
            name: "Server URL",
            desc: "Address of your self-hosted sync server.",
            control: {
              type: "text" as const,
              key: "serverUrl" as const,
              placeholder: "https://sync.example.com",
              validate: (value: string) => {
                if (!value.trim()) return;
                try { normalizeServerUrl(value); } catch (error) { return error instanceof Error ? error.message : "Invalid server URL."; }
              },
            },
          },
          {
            name: "Device name",
            desc: "Name shown for this installation on the server.",
            control: { type: "text" as const, key: "deviceName" as const, placeholder: "Laptop" },
          },
          {
            name: "Pairing code",
            desc: "Enter a one-time code created from the server shell.",
            render: (setting: Setting) => {
              setting.addText((text) => text
                .setPlaceholder("One-time pairing code")
                .setValue(this.plugin.pairingCode)
                .onChange((value) => { this.plugin.pairingCode = value.trim(); }));
            },
          },
          {
            name: "Pair device",
            desc: this.plugin.settings.deviceId
              ? `Paired device: ${this.plugin.settings.deviceId}.`
              : "Use the one-time code to create a device token.",
            disabled: () => !this.plugin.settings.serverUrl.trim() || !this.plugin.pairingCode.trim(),
            action: () => this.plugin.pairDevice(),
          },
          {
            name: "Refresh vaults",
            desc: "Load Vaults available to this device.",
            disabled: () => !this.plugin.settings.deviceToken,
            action: () => this.plugin.refreshVaults(),
          },
          ...(this.plugin.remoteVaults.length > 0
            ? [{
                name: "Remote Vault",
                desc: "Select the server Vault to associate with this local Vault.",
                control: { type: "dropdown" as const, key: "vaultId" as const, options: vaultOptions },
              }]
            : []),
          {
            name: "Sync now",
            desc: this.plugin.syncStatus,
            disabled: () => !this.plugin.settings.deviceToken || !this.plugin.settings.vaultId,
            action: () => this.plugin.syncNow(),
          },
        ],
      },
      {
        name: "Credential storage",
        desc: "The device token, sync metadata, and pending note operations are stored with this plugin's local data. They are not encrypted by this plugin.",
      },
    ];
  }
}
