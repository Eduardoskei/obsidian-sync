import type { VaultSyncStates } from "./sync-state.js";

export interface PluginSettings {
  serverUrl: string;
  deviceName: string;
  deviceId: string;
  deviceToken: string;
  refreshToken: string;
  deviceTokenSecretId: string;
  refreshTokenSecretId: string;
  deviceTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
  credentialUpgradeRequestId: string;
  refreshRequestId: string;
  secureStateKeyId: string;
  vaultId: string;
  automaticSync: boolean;
  syncStates: VaultSyncStates;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  serverUrl: "",
  deviceName: "Dispositivo Obsidian",
  deviceId: "",
  deviceToken: "",
  refreshToken: "",
  deviceTokenSecretId: "",
  refreshTokenSecretId: "",
  deviceTokenExpiresAt: "",
  refreshTokenExpiresAt: "",
  credentialUpgradeRequestId: "",
  refreshRequestId: "",
  secureStateKeyId: "",
  vaultId: "",
  automaticSync: true,
  syncStates: {},
};

export interface RemoteVault {
  id: string;
  name: string;
}
