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
    this.setTitle("Merge existing Vaults?");
    this.contentEl.empty();
    this.contentEl.createEl("p", {
      text: "This local Vault and the remote Vault both contain files. Merge adds files from each side and preserves different versions when paths collide.",
    });

    new Setting(this.contentEl).setName("Local files").setDesc(String(this.summary.localFiles));
    new Setting(this.contentEl).setName("Remote files").setDesc(String(this.summary.remoteFiles));
    new Setting(this.contentEl).setName("Same path and content").setDesc(`${this.summary.identicalFiles} will be linked without creating duplicates.`);
    new Setting(this.contentEl).setName("Different content at the same path").setDesc(
      `${this.summary.pathConflicts} collision${this.summary.pathConflicts === 1 ? "" : "s"}. The remote file keeps its path; each local file is preserved as a conflict copy.`,
    );
    new Setting(this.contentEl).setName("Only on this device").setDesc(String(this.summary.localOnlyFiles));
    new Setting(this.contentEl).setName("Only on the server").setDesc(String(this.summary.remoteOnlyFiles));
    this.contentEl.createEl("p", {
      text: "Cancel leaves both Vaults unchanged so you can review them before merging.",
    });

    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("Cancel").onClick(() => this.finish("cancel")))
      .addButton((button) => button.setButtonText("Merge Vaults").setCta().onClick(() => this.finish("merge")));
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
