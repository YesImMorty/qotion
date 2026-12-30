import type { UserId } from "@tn/core/contracts";
import { ApiError } from "./errors.ts";
import { buildHeaders, executeWithRetry, type ApiClientOptions } from "./request.ts";

export interface DownloadedFile {
  blob: Blob;
  /** From `Content-Disposition`; null when the server gave none. */
  fileName: string | null;
}

export async function performDownload(
  opts: ApiClientOptions,
  req: { path: string; account: number; userId: UserId },
): Promise<DownloadedFile> {
  try {
    return await executeWithRetry(opts, {
      account: req.account,
      userId: req.userId,
      run: (acct, uid) =>
        opts.fetch(req.path, {
          method: "GET",
          credentials: "same-origin",
          headers: buildHeaders({ account: acct, userId: uid, hasBody: false }),
        }),
      onSuccess: async (res) => {
        const encoded = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("content-disposition") ?? "")?.[1];
        return { blob: await res.blob(), fileName: encoded === undefined ? null : decodeURIComponent(encoded) };
      },
    });
  } catch (err) {
    if (err instanceof TypeError) throw new ApiError("NETWORK", err.message, { status: 0 });
    throw err;
  }
}
