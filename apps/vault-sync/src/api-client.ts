import { requestUrl, type RequestUrlParam } from "obsidian";
import type { BinaryFileOperation, NoteOperation, OperationResult, PullPage } from "@obsidian-sync/contracts";
import type { RemoteVault } from "./settings.js";

declare const __VAULT_SYNC_DEV__: boolean;
export const ALLOW_PRIVATE_LAN_HTTP = typeof __VAULT_SYNC_DEV__ !== "undefined" && __VAULT_SYNC_DEV__;

interface PairResponse {
  deviceId: string;
  deviceToken: string;
  refreshToken: string;
  expiresAt: string;
  refreshExpiresAt: string;
}

export interface DeviceCredentials extends PairResponse {}

export class SyncApiClient {
  private refreshPromise?: Promise<DeviceCredentials>;
  private currentDeviceToken?: string;

  constructor(
    private readonly serverUrl: string,
    private readonly session?: {
      deviceId: string;
      refreshToken: string;
      refreshRequestId: string;
      onRefreshRequestId: (requestId: string) => Promise<void>;
      onRefresh: (credentials: DeviceCredentials) => Promise<void>;
    },
  ) {}

  async pair(code: string, deviceName: string): Promise<PairResponse> {
    const response = await this.send<PairResponse>({
      method: "POST",
      path: "/v1/devices/pair",
      body: { code, deviceName },
    });
    return response;
  }

  async upgradeLegacyToken(deviceToken: string, requestId: string): Promise<DeviceCredentials> {
    const request = () => this.send<DeviceCredentials>({
      method: "POST",
      path: "/v1/devices/upgrade",
      deviceToken,
      body: { requestId },
    });
    return request().catch(() => request());
  }

  async refresh(deviceId: string, refreshToken: string, requestId: string): Promise<DeviceCredentials> {
    return this.send<DeviceCredentials>({ method: "POST", path: "/v1/devices/refresh", body: { deviceId, refreshToken, requestId } });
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

  async pushBinary(vaultId: string, deviceToken: string, operation: BinaryFileOperation): Promise<OperationResult> {
    const query = new URLSearchParams({ opId: operation.opId, noteId: operation.noteId, kind: operation.kind });
    if (operation.kind !== "create") query.set("baseVersion", String(operation.baseVersion));
    if (operation.kind === "create" || operation.kind === "rename") query.set("path", operation.path);
    const content = operation.kind === "create" || operation.kind === "update"
      ? base64ToArrayBuffer(operation.contentBase64)
      : new ArrayBuffer(0);
    const response = await this.send<OperationResult>({
      method: "POST",
      path: `/v1/vaults/${encodeURIComponent(vaultId)}/notes/files/push?${query.toString()}`,
      deviceToken,
      body: content,
      contentType: "application/octet-stream",
    });
    return response;
  }

  async downloadBinary(vaultId: string, noteId: string, version: number, deviceToken: string): Promise<ArrayBuffer> {
    return this.sendBinary(`/v1/vaults/${encodeURIComponent(vaultId)}/notes/files/${encodeURIComponent(noteId)}/content?version=${version}`, deviceToken);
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
    contentType?: string;
    deviceToken?: string;
  }, canRefresh = true): Promise<T> {
    const baseUrl = normalizeServerUrl(this.serverUrl);
    if (input.deviceToken && !this.currentDeviceToken) this.currentDeviceToken = input.deviceToken;
    const deviceToken = this.currentDeviceToken ?? input.deviceToken;
    const request: RequestUrlParam = {
      url: `${baseUrl}${input.path}`,
      method: input.method,
      headers: {
        ...(deviceToken ? { Authorization: `Bearer ${deviceToken}` } : {}),
        ...(input.body !== undefined ? { "Content-Type": input.contentType ?? "application/json" } : {}),
      },
      ...(input.body !== undefined ? { body: input.contentType ? input.body as string | ArrayBuffer : JSON.stringify(input.body) } : {}),
      throw: false,
    };
    const response = await requestUrl(request);
    if (response.status === 401 && deviceToken && canRefresh && this.session) {
      const credentials = await this.refreshSession();
      this.currentDeviceToken = credentials.deviceToken;
      return this.send<T>({ ...input, deviceToken: credentials.deviceToken }, false);
    }
    if (response.status < 200 || response.status >= 300) {
      const message = typeof response.json?.message === "string"
        ? response.json.message
        : `O servidor retornou HTTP ${response.status}.`;
      throw new Error(message);
    }
    return response.json as T;
  }

  private refreshSession(): Promise<DeviceCredentials> {
    if (!this.session) throw new Error("As credenciais de renovação do dispositivo não estão disponíveis.");
    if (!this.refreshPromise) {
      this.refreshPromise = (async () => {
        const session = this.session!;
        const requestId = session.refreshRequestId || crypto.randomUUID();
        if (!session.refreshRequestId) {
          session.refreshRequestId = requestId;
          await session.onRefreshRequestId(requestId);
        }
        const refreshToken = session.refreshToken;
        const attempt = () => this.refresh(session.deviceId, refreshToken, requestId);
        const credentials = await attempt().catch(() => attempt());
        {
          if (this.session) this.session.refreshToken = credentials.refreshToken;
          if (this.session) this.session.refreshRequestId = "";
          await this.session?.onRefresh(credentials);
          return credentials;
        }
      })().finally(() => { this.refreshPromise = undefined; });
    }
    return this.refreshPromise;
  }

  private async sendBinary(path: string, inputToken: string, canRefresh = true): Promise<ArrayBuffer> {
    if (!this.currentDeviceToken) this.currentDeviceToken = inputToken;
    const response = await requestUrl({
      url: `${normalizeServerUrl(this.serverUrl)}${path}`,
      method: "GET",
      headers: { Authorization: `Bearer ${this.currentDeviceToken}` },
      throw: false,
    });
    if (response.status === 401 && canRefresh && this.session) {
      const credentials = await this.refreshSession();
      this.currentDeviceToken = credentials.deviceToken;
      return this.sendBinary(path, credentials.deviceToken, false);
    }
    if (response.status < 200 || response.status >= 300) throw new Error(`O servidor retornou HTTP ${response.status} durante o download de um arquivo.`);
    return response.arrayBuffer;
  }
}

function base64ToArrayBuffer(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export function normalizeServerUrl(value: string, allowPrivateLanHttp = ALLOW_PRIVATE_LAN_HTTP): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Informe o endereço completo do servidor, por exemplo: https://sync.exemplo.com.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("O endereço do servidor deve usar HTTP ou HTTPS.");
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host);
  if (url.protocol === "http:" && !loopback && !(allowPrivateLanHttp && isPrivateIpAddress(host))) {
    throw new Error("Use HTTPS em servidores remotos. Versões de desenvolvimento também permitem HTTP para endereços IP privados da rede local.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("O endereço do servidor não pode incluir credenciais, parâmetros de consulta ou fragmentos.");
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
