import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/settings.js";
import { protectPluginSettings, restorePluginSettings, type StoredPluginSettings } from "../src/secure-store.js";

class MemorySecrets {
  values = new Map<string, string>();
  getSecret(id: string): string | null { return this.values.get(id) ?? null; }
  setSecret(id: string, secret: string): void { this.values.set(id, secret); }
}

describe("encrypted plugin storage", () => {
  let secrets: MemorySecrets;

  beforeEach(() => { secrets = new MemorySecrets(); });

  it("stores tokens in SecretStorage and encrypts the full sync state", async () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      deviceId: "device-1",
      deviceToken: "access-secret",
      refreshToken: "refresh-secret",
      syncStates: { vault: { cursor: 1, notes: {}, outbox: [], pendingConflicts: {}, manualResolutions: {}, pendingRenames: {} } },
    };
    const stored = await protectPluginSettings(secrets, settings);
    expect(JSON.stringify(stored)).not.toContain("access-secret");
    expect(JSON.stringify(stored)).not.toContain("refresh-secret");
    expect(JSON.stringify(stored)).not.toContain('"outbox"');
    expect(secrets.getSecret(settings.deviceTokenSecretId)).toBe("access-secret");
    expect(secrets.getSecret(settings.refreshTokenSecretId)).toBe("refresh-secret");

    const restored = await restorePluginSettings(secrets, stored, { ...DEFAULT_SETTINGS });
    expect(restored.deviceToken).toBe("access-secret");
    expect(restored.refreshToken).toBe("refresh-secret");
    expect(restored.syncStates).toEqual(settings.syncStates);
  });

  it("migrates prior plaintext settings and fails closed if the state key is missing", async () => {
    const oldSettings: StoredPluginSettings = { ...DEFAULT_SETTINGS, deviceToken: "old-token", syncStates: {} };
    const restored = await restorePluginSettings(secrets, oldSettings, { ...DEFAULT_SETTINGS });
    expect(restored.deviceToken).toBe("old-token");
    const saved = await protectPluginSettings(secrets, restored);
    expect(saved.deviceToken).toBeUndefined();
    expect(saved.encryptedSyncState).toBeDefined();

    secrets.values.delete(saved.encryptedSyncState!.keyId);
    await expect(restorePluginSettings(secrets, saved, { ...DEFAULT_SETTINGS })).rejects.toThrow("chave do estado de sincronização cifrado não está disponível");
  });
});
