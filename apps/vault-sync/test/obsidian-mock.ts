import { vi } from "vitest";

export const requestUrl = vi.fn();

export class TFile {
  extension: string;

  constructor(public path: string) {
    this.extension = path.split(".").at(-1) ?? "";
  }
}

export class TFolder {
  constructor(public path: string) {}
}
