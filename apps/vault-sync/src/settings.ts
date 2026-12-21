export interface PluginSettings {
  serverUrl: string;
  deviceName: string;
  deviceId: string;
  deviceToken: string;
  vaultId: string;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  serverUrl: "",
  deviceName: "Obsidian device",
  deviceId: "",
  deviceToken: "",
  vaultId: "",
};

export interface RemoteVault {
  id: string;
  name: string;
}
