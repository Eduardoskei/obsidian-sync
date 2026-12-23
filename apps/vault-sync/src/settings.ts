import type { VaultSyncStates } from "./sync-state.js";

export interface PluginSettings {
  serverUrl: string;
  deviceName: string;
  deviceId: string;
  deviceToken: string;
  vaultId: string;
  automaticSync: boolean;
  syncStates: VaultSyncStates;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  serverUrl: "",
  deviceName: "Obsidian device",
  deviceId: "",
  deviceToken: "",
  vaultId: "",
  automaticSync: true,
  syncStates: {},
};

export interface RemoteVault {
  id: string;
  name: string;
}
