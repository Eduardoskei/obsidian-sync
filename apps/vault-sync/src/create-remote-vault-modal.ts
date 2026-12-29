import { Modal, Notice, Setting, type App, type ButtonComponent } from "obsidian";
import type VaultSyncPlugin from "./main.js";

export class CreateRemoteVaultModal extends Modal {
  private vaultName = "";
  private createButton?: ButtonComponent;
  private submitting = false;

  constructor(app: App, private readonly plugin: VaultSyncPlugin) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Criar Vault remoto");
    this.contentEl.empty();

    new Setting(this.contentEl)
      .setName("Nome do Vault")
      .setDesc("Informe um nome com 1 a 100 caracteres.")
      .addText((text) => text
        .setPlaceholder("Notas pessoais")
        .onChange((value) => {
          this.vaultName = value;
          this.updateCreateButton();
        }));

    new Setting(this.contentEl)
      .addButton((button) => {
        button.setButtonText("Cancelar").onClick(() => this.close());
      })
      .addButton((button) => {
        this.createButton = button;
        button.setButtonText("Criar Vault").setCta().setDisabled(true).onClick(() => {
          void this.createVault();
        });
      });
  }

  private updateCreateButton(): void {
    const name = this.vaultName.trim();
    this.createButton?.setDisabled(this.submitting || name.length < 1 || name.length > 100);
  }

  private async createVault(): Promise<void> {
    const name = this.vaultName.trim();
    if (name.length < 1 || name.length > 100 || this.submitting) return;

    this.submitting = true;
    this.updateCreateButton();
    try {
      const vault = await this.plugin.createRemoteVault(name);
      new Notice(`Vault remoto “${vault.name}” criado.`);
      this.close();
    } catch (error) {
      new Notice(`Não foi possível criar o Vault: ${error instanceof Error ? error.message : "Erro inesperado."}`);
    } finally {
      this.submitting = false;
      this.updateCreateButton();
    }
  }
}
