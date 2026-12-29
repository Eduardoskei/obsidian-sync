import { Notice, PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
import { normalizeServerUrl } from "./api-client.js";
import { CreateRemoteVaultModal } from "./create-remote-vault-modal.js";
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
    const pendingConflicts = this.plugin.getPendingManualResolutions();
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
            desc: "Enter a one-time code created from the installation page or server shell.",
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
          {
            name: "Create remote Vault",
            desc: "Create a Vault on the server and add it to this list without changing the current selection.",
            disabled: () => !this.plugin.settings.deviceToken,
            action: () => new CreateRemoteVaultModal(this.app, this.plugin).open(),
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
          {
            name: "Automatic sync",
            desc: "Sync local file changes 5 seconds after the last change. Remote changes are checked when a sync runs; there is no periodic polling.",
            render: (setting: Setting) => {
              setting.addToggle((toggle) => toggle
                .setValue(this.plugin.settings.automaticSync)
                .onChange((enabled) => {
                  void this.plugin.setAutomaticSync(enabled).catch((error) => {
                    new Notice(`Could not save automatic sync setting: ${error instanceof Error ? error.message : "Unexpected error."}`);
                  });
                }));
            },
          },
          ...pendingConflicts.map(({ opId, conflict }) => ({
            name: `Conflict: ${conflict.canonicalNote.path}`,
            desc: conflict.operation.kind === "rename"
              ? conflict.canonicalNote.deleted
                ? `The server deleted version ${conflict.canonicalNote.version}; choose whether to keep that deletion or recreate the local note at “${conflict.attemptedPath ?? conflict.operation.path}”.`
                : `The server kept version ${conflict.canonicalNote.version} at “${conflict.canonicalNote.path}”; your rename to “${conflict.attemptedPath ?? conflict.operation.path}” needs a choice.`
              : `The server kept version ${conflict.canonicalNote.version} at “${conflict.canonicalNote.path}”; your delete needs a choice.`,
            render: (setting: Setting) => {
              setting.addButton((button) => button
                .setButtonText("Keep server version")
                .setTooltip(conflict.operation.kind === "rename"
                  ? conflict.canonicalNote.deleted
                    ? "Move the local renamed note to the device trash and keep the server deletion."
                    : "Move the local renamed note to the device trash and restore the server path."
                  : "Restore the current server note in this local Vault.")
                .onClick(() => { void this.plugin.resolveManualConflict(opId, "server"); }));
              setting.addButton((button) => button
                .setButtonText("Retry local change")
                .setTooltip("Create a new operation using the latest server version, then sync again.")
                .onClick(() => { void this.plugin.resolveManualConflict(opId, "local"); }));
            },
          })),
        ],
      },
      {
        name: "Credential storage",
        desc: "Device credentials are stored in Obsidian SecretStorage. Sync state and pending note operations are encrypted with AES-GCM before they are saved by this plugin.",
      },
    ];
  }
}
