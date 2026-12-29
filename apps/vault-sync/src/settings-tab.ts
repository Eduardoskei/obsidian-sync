import { Notice, PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
import { normalizeServerUrl } from "./api-client.js";
import { CreateRemoteVaultModal } from "./create-remote-vault-modal.js";
import type VaultSyncPlugin from "./main.js";
import type { PluginSettings } from "./settings.js";

export class VaultSyncSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: VaultSyncPlugin) {
    super(app, plugin);
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "serverUrl") {
      await this.plugin.updateServerUrl(String(value));
      return;
    }
    await super.setControlValue(key, value);
  }

  getSettingDefinitions(): SettingDefinitionItem<keyof PluginSettings & string>[] {
    const vaultOptions = Object.fromEntries(this.plugin.remoteVaults.map((vault) => [vault.id, vault.name]));
    const pendingConflicts = this.plugin.getPendingManualResolutions();
    if (this.plugin.settings.vaultId && !(this.plugin.settings.vaultId in vaultOptions)) {
      vaultOptions[this.plugin.settings.vaultId] = "Vault selecionado (atualize a lista)";
    }

    return [
      {
        type: "group" as const,
        heading: "Conexão",
        items: [
          {
            name: "Endereço do servidor",
            desc: "Endereço do seu servidor de sincronização.",
            control: {
              type: "text" as const,
              key: "serverUrl" as const,
              placeholder: "https://sync.example.com",
              validate: (value: string) => {
                if (!value.trim()) return;
                try { normalizeServerUrl(value); } catch (error) { return error instanceof Error ? error.message : "Endereço do servidor inválido."; }
              },
            },
          },
          {
            name: "Nome do dispositivo",
            desc: "Nome desta instalação exibido no servidor.",
            control: { type: "text" as const, key: "deviceName" as const, placeholder: "Notebook" },
          },
          {
            name: "Código de pareamento",
            desc: "Informe um código de uso único criado na página de instalação ou no terminal do servidor.",
            render: (setting: Setting) => {
              setting.addText((text) => text
                .setPlaceholder("Código de pareamento de uso único")
                .setValue(this.plugin.pairingCode)
                .onChange((value) => { this.plugin.pairingCode = value.trim(); }));
            },
          },
          {
            name: "Parear dispositivo",
            desc: this.plugin.settings.deviceId
              ? `Dispositivo pareado: ${this.plugin.settings.deviceId}.`
              : "Use o código de uso único para criar um token para o dispositivo.",
            disabled: () => !this.plugin.settings.serverUrl.trim() || !this.plugin.pairingCode.trim(),
            action: () => this.plugin.pairDevice(),
          },
          {
            name: "Atualizar lista de Vaults",
            desc: "Carrega os Vaults disponíveis para este dispositivo.",
            disabled: () => !this.plugin.settings.deviceToken,
            action: () => this.plugin.refreshVaults(),
          },
          {
            name: "Criar Vault remoto",
            desc: "Cria um Vault no servidor e o adiciona à lista sem alterar a seleção atual.",
            disabled: () => !this.plugin.settings.deviceToken,
            action: () => new CreateRemoteVaultModal(this.app, this.plugin).open(),
          },
          ...(this.plugin.remoteVaults.length > 0
            ? [{
                name: "Vault remoto",
                desc: "Selecione o Vault do servidor que será associado a este Vault local.",
                control: { type: "dropdown" as const, key: "vaultId" as const, options: vaultOptions },
              }]
            : []),
          {
            name: "Sincronizar agora",
            desc: this.plugin.syncStatus,
            disabled: () => !this.plugin.settings.deviceToken || !this.plugin.settings.vaultId,
            action: () => this.plugin.syncNow(),
          },
          {
            name: "Sincronização automática",
            desc: "Sincroniza alterações locais 5 segundos após a última mudança. Alterações remotas são verificadas quando uma sincronização é iniciada; não há consultas periódicas.",
            render: (setting: Setting) => {
              setting.addToggle((toggle) => toggle
                .setValue(this.plugin.settings.automaticSync)
                .onChange((enabled) => {
                  void this.plugin.setAutomaticSync(enabled).catch((error) => {
                    new Notice(`Não foi possível salvar a configuração de sincronização automática: ${error instanceof Error ? error.message : "Erro inesperado."}`);
                  });
                }));
            },
          },
          ...pendingConflicts.map(({ opId, conflict }) => ({
            name: `Conflito: ${conflict.canonicalNote.path}`,
            desc: conflict.operation.kind === "rename"
              ? conflict.canonicalNote.deleted
                ? `O servidor excluiu a versão ${conflict.canonicalNote.version}; escolha se quer manter a exclusão ou recriar o arquivo local em “${conflict.attemptedPath ?? conflict.operation.path}”.`
                : `O servidor manteve a versão ${conflict.canonicalNote.version} em “${conflict.canonicalNote.path}”; escolha o que fazer com a renomeação para “${conflict.attemptedPath ?? conflict.operation.path}”.`
              : `O servidor manteve a versão ${conflict.canonicalNote.version} em “${conflict.canonicalNote.path}”; escolha o que fazer com a exclusão.`,
            render: (setting: Setting) => {
              setting.addButton((button) => button
                .setButtonText("Manter versão do servidor")
                .setTooltip(conflict.operation.kind === "rename"
                  ? conflict.canonicalNote.deleted
                    ? "Mova o arquivo local renomeado para a lixeira do dispositivo e mantenha a exclusão do servidor."
                    : "Mova o arquivo local renomeado para a lixeira do dispositivo e restaure o caminho do servidor."
                  : "Restaure neste Vault local o arquivo atual do servidor.")
                .onClick(() => { void this.plugin.resolveManualConflict(opId, "server"); }));
              setting.addButton((button) => button
                .setButtonText("Tentar alteração local novamente")
                .setTooltip("Cria uma nova operação usando a versão mais recente do servidor e sincroniza novamente.")
                .onClick(() => { void this.plugin.resolveManualConflict(opId, "local"); }));
            },
          })),
        ],
      },
      {
        name: "Armazenamento de credenciais",
        desc: "As credenciais do dispositivo ficam no SecretStorage do Obsidian. O estado da sincronização e as operações pendentes são cifrados com AES-GCM antes de serem salvos pelo plugin.",
      },
    ];
  }
}
