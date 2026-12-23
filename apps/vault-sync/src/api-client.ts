import { requestUrl, type RequestUrlParam } from "obsidian";
import type { NoteOperation, OperationResult, PullPage } from "@obsidian-sync/contracts";
import type { RemoteVault } from "./settings.js";

declare const __VAULT_SYNC_DEV__: boolean;
export const ALLOW_PRIVATE_LAN_HTTP = typeof __VAULT_SYNC_DEV__ !== "undefined" && __VAULT_SYNC_DEV__;

interface PairResponse {
  deviceId: string;
  deviceToken: string;
}

export class SyncApiClient {
  constructor(private readonly serverUrl: string) {}

  async pair(code: string, deviceName: string): Promise<PairResponse> {
    const response = await this.send<PairResponse>({
      method: "POST",
      path: "/v1/devices/pair",
      body: { code, deviceName },
    });
    return response;
  }

  async listVaults(deviceToken: string): Promise<RemoteVault[]> {
    return this.send<RemoteVault[]>({
      method: "GET",
      path: "/v1/vaults",
      deviceToken,
    });
  }

  async createVault(deviceToken: string, name: string): Promise<RemoteVault> {
    return this.send<RemoteVault>({
      method: "POST",
      path: "/v1/vaults",
      deviceToken,
      body: { name },
    });
  }

  async pushNote(vaultId: string, deviceToken: string, operation: NoteOperation): Promise<OperationResult> {
    const { deviceId: _deviceId, ...body } = operation;
    return this.send<OperationResult>({
      method: "POST",
      path: `/v1/vaults/${encodeURIComponent(vaultId)}/notes/push`,
      deviceToken,
      body,
    });
  }

  async pullNotes(vaultId: string, deviceToken: string, afterCursor: number, limit = 100): Promise<PullPage> {
    const query = new URLSearchParams({ afterCursor: String(afterCursor), limit: String(limit) });
    return this.send<PullPage>({
      method: "GET",
      path: `/v1/vaults/${encodeURIComponent(vaultId)}/notes/pull?${query.toString()}`,
      deviceToken,
    });
  }

  private async send<T>(input: {
    method: "GET" | "POST";
    path: string;
    body?: unknown;
    deviceToken?: string;
  }): Promise<T> {
    const baseUrl = normalizeServerUrl(this.serverUrl);
    const request: RequestUrlParam = {
      url: `${baseUrl}${input.path}`,
      method: input.method,
      headers: {
        ...(input.deviceToken ? { Authorization: `Bearer ${input.deviceToken}` } : {}),
        ...(input.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(input.body ? { body: JSON.stringify(input.body) } : {}),
      throw: false,
    };
    const response = await requestUrl(request);
    if (response.status < 200 || response.status >= 300) {
      const message = typeof response.json?.message === "string"
        ? response.json.message
        : `The server returned HTTP ${response.status}.`;
      throw new Error(message);
    }
    return response.json as T;
  }
}

export function normalizeServerUrl(value: string, allowPrivateLanHttp = ALLOW_PRIVATE_LAN_HTTP): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Enter a full server URL, such as https://sync.example.com.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("The server URL must use HTTP or HTTPS.");
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host);
  if (url.protocol === "http:" && !loopback && !(allowPrivateLanHttp && isPrivateIpAddress(host))) {
    throw new Error("Use HTTPS for remote servers. Development builds also allow HTTP for private LAN IP addresses.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The server URL cannot include credentials, a query, or a fragment.");
  }
  return url.toString().replace(/\/+$/, "");
}

function isPrivateIpAddress(host: string): boolean {
  const ipv4 = host.split(".").map(Number);
  if (ipv4.length === 4 && ipv4.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    return ipv4[0] === 10
      || (ipv4[0] === 172 && ipv4[1] >= 16 && ipv4[1] <= 31)
      || (ipv4[0] === 192 && ipv4[1] === 168);
  }
  const ipv6Host = host.replace(/^\[|\]$/g, "");
  if (ipv6Host.includes(":")) {
    const firstHextet = Number.parseInt(ipv6Host.split(":")[0] ?? "", 16);
    return Number.isInteger(firstHextet) && firstHextet >= 0xfc00 && firstHextet <= 0xfdff;
  }
  return false;
}
