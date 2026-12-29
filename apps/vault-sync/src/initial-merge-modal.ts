import { Modal, Setting, type App } from "obsidian";
import type { InitialMergeSummary } from "./sync-engine.js";

export type InitialMergeChoice = "merge" | "cancel";

/** Requires an explicit choice before combining two already populated Vaults. */
export class InitialMergeModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly summary: InitialMergeSummary,
    private readonly resolveChoice: (choice: InitialMergeChoice) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Mesclar Vaults existentes?");
    this.contentEl.empty();
    this.contentEl.createEl("p", {
      text: "Este Vault local e o Vault remoto já contêm arquivos. A mesclagem reúne os arquivos dos dois lados e preserva versões diferentes quando os caminhos coincidem.",
    });

    new Setting(this.contentEl).setName("Arquivos locais").setDesc(String(this.summary.localFiles));
    new Setting(this.contentEl).setName("Arquivos remotos").setDesc(String(this.summary.remoteFiles));
    new Setting(this.contentEl).setName("Mesmo caminho e conteúdo").setDesc(`${this.summary.identicalFiles} serão associados sem criar duplicatas.`);
    new Setting(this.contentEl).setName("Conteúdos diferentes no mesmo caminho").setDesc(
      `${this.summary.pathConflicts} ${this.summary.pathConflicts === 1 ? "conflito" : "conflitos"}. O arquivo remoto mantém o caminho; cada arquivo local é preservado como cópia de conflito.`,
    );
    new Setting(this.contentEl).setName("Somente neste dispositivo").setDesc(String(this.summary.localOnlyFiles));
    new Setting(this.contentEl).setName("Somente no servidor").setDesc(String(this.summary.remoteOnlyFiles));
    this.contentEl.createEl("p", {
      text: "Cancelar mantém os dois Vaults inalterados para que você possa revisá-los antes da mesclagem.",
    });

    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("Cancelar").onClick(() => this.finish("cancel")))
      .addButton((button) => button.setButtonText("Mesclar Vaults").setCta().onClick(() => this.finish("merge")));
  }

  onClose(): void {
    this.contentEl.empty();
    if (this.settled) return;
    this.settled = true;
    this.resolveChoice("cancel");
  }

  private finish(choice: InitialMergeChoice): void {
    if (this.settled) return;
    this.settled = true;
    this.resolveChoice(choice);
    this.close();
  }
}
