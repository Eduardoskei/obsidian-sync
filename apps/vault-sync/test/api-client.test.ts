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

  it("uses the public pairing, Vault listing, and paged pull endpoints", async () => {
    const client = new SyncApiClient("https://sync.example.com/");

    requestUrlMock.mockResolvedValueOnce({ status: 201, json: { deviceId: "device-1", deviceToken: "token-1" } });
    await client.pair("pairing-code", "Laptop");
    expect(requestUrlMock.mock.calls[0]?.[0]).toMatchObject({
      method: "POST",
      url: "https://sync.example.com/v1/devices/pair",
      body: JSON.stringify({ code: "pairing-code", deviceName: "Laptop" }),
    });
    expect(requestUrlMock.mock.calls[0]?.[0].headers).not.toHaveProperty("Authorization");

    requestUrlMock.mockResolvedValueOnce({ status: 200, json: [{ id: "vault-1", name: "Personal" }] });
    await client.listVaults("token-1");
    expect(requestUrlMock.mock.calls[1]?.[0]).toMatchObject({
      method: "GET",
      url: "https://sync.example.com/v1/vaults",
      headers: { Authorization: "Bearer token-1" },
    });

    requestUrlMock.mockResolvedValueOnce({ status: 200, json: { upperBound: 9, nextCursor: 4, changes: [], hasMore: true } });
    await client.pullNotes("vault/id", "token-1", 3, 17);
    expect(requestUrlMock.mock.calls[2]?.[0]).toMatchObject({
      method: "GET",
      url: "https://sync.example.com/v1/vaults/vault%2Fid/notes/pull?afterCursor=3&limit=17",
      headers: { Authorization: "Bearer token-1" },
    });
  });

  it("surfaces an API error message and falls back to the HTTP status", async () => {
    requestUrlMock.mockResolvedValueOnce({ status: 401, json: { message: "Device revoked" } });
    await expect(new SyncApiClient("https://sync.example.com").listVaults("bad-token"))
      .rejects.toThrow("Device revoked");

    requestUrlMock.mockResolvedValueOnce({ status: 502, json: {} });
    await expect(new SyncApiClient("https://sync.example.com").listVaults("token"))
      .rejects.toThrow("HTTP 502");
  });

  it("retries a lost refresh response with the same idempotency key and retries the API call with the rotated token", async () => {
    const onRefresh = vi.fn(async () => undefined);
    const onRefreshRequestId = vi.fn(async () => undefined);
    const client = new SyncApiClient("https://sync.example.com", {
      deviceId: "device-1",
      refreshToken: "refresh-old",
      refreshRequestId: "",
      onRefreshRequestId,
      onRefresh,
    });
    requestUrlMock
      .mockResolvedValueOnce({ status: 401, json: { message: "Expired" } })
      .mockRejectedValueOnce(new Error("Connection closed after server commit"))
      .mockResolvedValueOnce({ status: 201, json: { deviceId: "device-1", deviceToken: "access-new", refreshToken: "refresh-new", expiresAt: "later", refreshExpiresAt: "later" } })
      .mockResolvedValueOnce({ status: 200, json: [{ id: "vault-1", name: "Personal" }] });

    await expect(client.listVaults("access-old")).resolves.toEqual([{ id: "vault-1", name: "Personal" }]);
    const firstRefreshBody = JSON.parse(requestUrlMock.mock.calls[1]![0].body as string);
    const retriedRefreshBody = JSON.parse(requestUrlMock.mock.calls[2]![0].body as string);
    expect(retriedRefreshBody).toEqual(firstRefreshBody);
    expect(firstRefreshBody).toMatchObject({ deviceId: "device-1", refreshToken: "refresh-old", requestId: expect.any(String) });
    expect(requestUrlMock.mock.calls[3]?.[0].headers).toMatchObject({ Authorization: "Bearer access-new" });
    expect(onRefreshRequestId).toHaveBeenCalledWith(firstRefreshBody.requestId);
    expect(onRefresh).toHaveBeenCalledOnce();
  });
});

describe("normalizeServerUrl", () => {
  it("requires HTTPS for private LAN addresses in production builds", () => {
    expect(ALLOW_PRIVATE_LAN_HTTP).toBe(false);
    expect(() => normalizeServerUrl("http://10.0.1.111:3000")).toThrow("Use HTTPS em servidores remotos");
    expect(normalizeServerUrl("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
  });

  it("allows private IPs over HTTP when development mode is explicitly enabled", () => {
    expect(normalizeServerUrl("http://10.0.1.111:3000", true)).toBe("http://10.0.1.111:3000");
    expect(normalizeServerUrl("http://192.168.1.20:3000", true)).toBe("http://192.168.1.20:3000");
    expect(normalizeServerUrl("http://[fd00::1234]:3000", true)).toBe("http://[fd00::1234]:3000");
  });

  it("still rejects public and hostname HTTP endpoints in development mode", () => {
    expect(() => normalizeServerUrl("http://8.8.8.8:3000", true)).toThrow("Use HTTPS em servidores remotos");
    expect(() => normalizeServerUrl("http://sync.example.com", true)).toThrow("Use HTTPS em servidores remotos");
  });

  it("rejects unsupported schemes, credentials, query strings, and fragments", () => {
    expect(() => normalizeServerUrl("ftp://sync.example.com")).toThrow("deve usar HTTP ou HTTPS");
    expect(() => normalizeServerUrl("https://user:pass@sync.example.com")).toThrow("não pode incluir credenciais");
    expect(() => normalizeServerUrl("https://sync.example.com?tenant=one")).toThrow("não pode incluir credenciais");
    expect(() => normalizeServerUrl("https://sync.example.com/#docs")).toThrow("não pode incluir credenciais");
  });
});
