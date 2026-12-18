import { ipcMain, type WebContents } from "electron";
import type { DuplicateScanResult } from "../../types/libraryHealth";
import { scanDuplicateFiles } from "../services/library/duplicateFiles";

let active: { owner: WebContents; controller: AbortController } | undefined;

export function registerLibraryHealthHandlers() {
  ipcMain.handle("scan-duplicate-files", async ({ sender }): Promise<DuplicateScanResult> => {
    if (active) return { status: "busy" };
    const controller = new AbortController();
    const cancel = () => controller.abort();
    active = { owner: sender, controller };
    sender.once("destroyed", cancel);
    try {
      const result = await scanDuplicateFiles(controller.signal, (progress) => {
        if (!sender.isDestroyed() && !controller.signal.aborted)
          sender.send("duplicate-scan-progress", progress);
      });
      return { status: "done", ...result };
    } catch (error) {
      if (controller.signal.aborted) return { status: "cancelled" };
      console.error("Couldn’t check for identical files:", error);
      return { status: "failed" };
    } finally {
      sender.removeListener("destroyed", cancel);
      active = undefined;
    }
  });
  ipcMain.handle("cancel-duplicate-scan", ({ sender }) => {
    if (active?.owner === sender) active.controller.abort();
  });
}
