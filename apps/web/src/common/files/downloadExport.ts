import type { UserId } from "@tn/core/contracts";
import { ApiError, api } from "../api/index.ts";
import { OFFLINE_MESSAGES, OFFLINE_UNSUPPORTED, isOfflineError } from "../offline/errors.ts";
import { showProgressToast, toastStore } from "../ui/index.ts";

/** Fetches an export and saves it as a file; a toast tells that it is being made, or why it failed. */
export async function downloadExport(path: string, account: { account: number; userId: UserId }): Promise<void> {
  const endProgress = showProgressToast("Exporting…");
  try {
    const { blob, fileName } = await api().client.download(path, account);
    saveBlob(blob, fileName ?? "export.zip");
  } catch (err) {
    toastStore.show({ message: failureText(err) });
  } finally {
    endProgress();
  }
}

function failureText(err: unknown): string {
  if (!navigator.onLine || isOfflineError(err)) return OFFLINE_MESSAGES[OFFLINE_UNSUPPORTED];
  if (err instanceof ApiError && err.code === "LIMIT_EXCEEDED") return err.message;
  if (err instanceof ApiError && err.code === "RATE_LIMITED") return "Too many exports. Try again in a few minutes.";
  return "Couldn't export. Try again.";
}

/** Safari reads the blob only after the click has been handled. */
const REVOKE_DELAY_MS = 60_000;

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
