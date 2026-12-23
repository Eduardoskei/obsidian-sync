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
    this.setTitle("Create remote Vault");
    this.contentEl.empty();

    new Setting(this.contentEl)
      .setName("Vault name")
      .setDesc("Enter a name from 1 to 100 characters.")
      .addText((text) => text
        .setPlaceholder("Personal Notes")
        .onChange((value) => {
          this.vaultName = value;
          this.updateCreateButton();
        }));

    new Setting(this.contentEl)
      .addButton((button) => {
        button.setButtonText("Cancel").onClick(() => this.close());
      })
      .addButton((button) => {
        this.createButton = button;
        button.setButtonText("Create Vault").setCta().setDisabled(true).onClick(() => {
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
      new Notice(`Created remote Vault “${vault.name}”.`);
      this.close();
    } catch (error) {
      new Notice(`Could not create Vault: ${error instanceof Error ? error.message : "Unexpected error."}`);
    } finally {
      this.submitting = false;
      this.updateCreateButton();
    }
  }
}
