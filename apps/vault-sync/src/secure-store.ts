import type { PluginSettings } from "./settings.js";
import type { VaultSyncStates } from "./sync-state.js";

interface SecretStorageLike {
  getSecret(id: string): string | null;
  setSecret(id: string, secret: string): void;
}

interface EncryptedState {
  keyId: string;
  iv: string;
  ciphertext: string;
}

export type StoredPluginSettings = Partial<PluginSettings> & { encryptedSyncState?: EncryptedState };

export async function restorePluginSettings(
  secretStorage: SecretStorageLike,
  stored: StoredPluginSettings | null,
  defaults: PluginSettings,
): Promise<PluginSettings> {
  const settings = { ...defaults, ...stored } as PluginSettings;

  if (settings.deviceTokenSecretId) {
    const token = secretStorage.getSecret(settings.deviceTokenSecretId);
    if (!token) throw new Error("O token do dispositivo não está disponível no armazenamento seguro do Obsidian.");
    settings.deviceToken = token;
  }
  if (settings.refreshTokenSecretId) {
    const token = secretStorage.getSecret(settings.refreshTokenSecretId);
    if (!token) throw new Error("O token de renovação não está disponível no armazenamento seguro do Obsidian.");
    settings.refreshToken = token;
  }

  if (stored?.encryptedSyncState) {
    settings.secureStateKeyId = stored.encryptedSyncState.keyId;
    const encodedKey = secretStorage.getSecret(stored.encryptedSyncState.keyId);
    if (!encodedKey) throw new Error("A chave do estado de sincronização cifrado não está disponível no armazenamento seguro do Obsidian.");
    settings.syncStates = await decryptState(stored.encryptedSyncState, encodedKey);
  } else {
    if (settings.secureStateKeyId) throw new Error("O envelope cifrado do estado de sincronização não está nos dados do plugin.");
    settings.syncStates ??= {};
  }

  return settings;
}

export async function protectPluginSettings(secretStorage: SecretStorageLike, settings: PluginSettings): Promise<StoredPluginSettings> {
  const next = { ...settings };
  if (next.deviceToken) {
    next.deviceTokenSecretId ||= `vault-sync-access-${crypto.randomUUID()}`;
    secretStorage.setSecret(next.deviceTokenSecretId, next.deviceToken);
  }
  if (next.refreshToken) {
    next.refreshTokenSecretId ||= `vault-sync-refresh-${crypto.randomUUID()}`;
    secretStorage.setSecret(next.refreshTokenSecretId, next.refreshToken);
  }
  settings.deviceTokenSecretId = next.deviceTokenSecretId;
  settings.refreshTokenSecretId = next.refreshTokenSecretId;

  let keyId = settings.secureStateKeyId;
  if (!keyId) {
    keyId = `vault-sync-state-${crypto.randomUUID()}`;
    secretStorage.setSecret(keyId, bytesToBase64(crypto.getRandomValues(new Uint8Array(32))));
    settings.secureStateKeyId = keyId;
  }
  const key = secretStorage.getSecret(keyId);
  if (!key) throw new Error("A chave do estado de sincronização cifrado não está disponível no armazenamento seguro do Obsidian.");
  const encryptedSyncState = await encryptState(settings.syncStates, keyId, key);

  const { deviceToken, refreshToken, syncStates, encryptedSyncState: _encryptedSyncState, ...publicSettings } = settings as PluginSettings & { encryptedSyncState?: EncryptedState };
  return { ...publicSettings, encryptedSyncState };
}

async function encryptState(syncStates: VaultSyncStates, keyId: string, encodedKey: string): Promise<EncryptedState> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", toArrayBuffer(base64ToBytes(encodedKey)), { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(iv) }, key, toArrayBuffer(new TextEncoder().encode(JSON.stringify(syncStates))));
  return { keyId, iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)) };
}

async function decryptState(encrypted: EncryptedState, encodedKey: string): Promise<VaultSyncStates> {
  try {
    const key = await crypto.subtle.importKey("raw", toArrayBuffer(base64ToBytes(encodedKey)), { name: "AES-GCM" }, false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toArrayBuffer(base64ToBytes(encrypted.iv)) }, key, toArrayBuffer(base64ToBytes(encrypted.ciphertext)));
    return JSON.parse(new TextDecoder().decode(plaintext)) as VaultSyncStates;
  } catch {
    throw new Error("Não foi possível decifrar o estado de sincronização salvo. A chave ou os dados cifrados podem estar danificados.");
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
