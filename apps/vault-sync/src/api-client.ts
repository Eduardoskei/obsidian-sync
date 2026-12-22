import { requestUrl, type RequestUrlParam } from "obsidian";
import type { NoteOperation, OperationResult, PullPage } from "@obsidian-sync/contracts";
import type { RemoteVault } from "./settings.js";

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

  async pushNote(vaultId: string, deviceToken: string, operation: NoteOperation): Promise<OperationResult> {
    return this.send<OperationResult>({
      method: "POST",
      path: `/v1/vaults/${encodeURIComponent(vaultId)}/notes/push`,
      deviceToken,
      body: operation,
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

export function normalizeServerUrl(value: string): string {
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
  if (url.protocol === "http:" && !loopback) {
    throw new Error("Use HTTPS for remote servers. HTTP is allowed only for a local server.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The server URL cannot include credentials, a query, or a fragment.");
  }
  return url.toString().replace(/\/+$/, "");
}
