import type { NoteOperation } from "@obsidian-sync/contracts";
import { requestUrl } from "obsidian";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ALLOW_PRIVATE_LAN_HTTP, normalizeServerUrl, SyncApiClient } from "../src/api-client.js";

const requestUrlMock = vi.mocked(requestUrl);

describe("SyncApiClient", () => {
  beforeEach(() => {
    requestUrlMock.mockReset();
    requestUrlMock.mockResolvedValue({
      status: 201,
      json: { status: "applied", note: { noteId: "note-1" } },
    });
  });

  it("omits deviceId from pushed operations and authenticates with the device token", async () => {
    const operation: NoteOperation = {
      kind: "create",
      opId: "op-1",
      deviceId: "device-1",
      noteId: "note-1",
      baseVersion: null,
      path: "MVP-smoke.md",
      content: "Smoke test",
    };

    await new SyncApiClient("https://sync.example.com").pushNote("vault-1", "token-1", operation);

    expect(requestUrlMock).toHaveBeenCalledOnce();
    const request = requestUrlMock.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      method: "POST",
      url: "https://sync.example.com/v1/vaults/vault-1/notes/push",
      headers: {
        Authorization: "Bearer token-1",
        "Content-Type": "application/json",
      },
      throw: false,
    });
    expect(JSON.parse(request.body)).toEqual({
      kind: "create",
      opId: "op-1",
      noteId: "note-1",
      baseVersion: null,
      path: "MVP-smoke.md",
      content: "Smoke test",
    });
  });
});

describe("normalizeServerUrl", () => {
  it("requires HTTPS for private LAN addresses in production builds", () => {
    expect(ALLOW_PRIVATE_LAN_HTTP).toBe(false);
    expect(() => normalizeServerUrl("http://10.0.1.111:3000")).toThrow("Use HTTPS for remote servers");
    expect(normalizeServerUrl("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
  });

  it("allows private IPs over HTTP when development mode is explicitly enabled", () => {
    expect(normalizeServerUrl("http://10.0.1.111:3000", true)).toBe("http://10.0.1.111:3000");
    expect(normalizeServerUrl("http://192.168.1.20:3000", true)).toBe("http://192.168.1.20:3000");
    expect(normalizeServerUrl("http://[fd00::1234]:3000", true)).toBe("http://[fd00::1234]:3000");
  });

  it("still rejects public and hostname HTTP endpoints in development mode", () => {
    expect(() => normalizeServerUrl("http://8.8.8.8:3000", true)).toThrow("Use HTTPS for remote servers");
    expect(() => normalizeServerUrl("http://sync.example.com", true)).toThrow("Use HTTPS for remote servers");
  });
});
