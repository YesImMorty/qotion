import {
  ACCOUNT_HEADER,
  ApiError as ApiErrorSchema,
  IF_MATCH_HEADER,
  MUTATION_HEADER,
  USER_HEADER,
  type UserId,
} from "@tn/core/contracts";
import { saveOfflineAccounts } from "../offline/accounts.ts";
import { lockUser } from "../offline/sessionLock.ts";
import type { AccountDirectory } from "./accounts.ts";
import { ApiError } from "./errors.ts";
import { validationMessage } from "./validation.ts";

export interface ApiClientOptions {
  fetch: typeof globalThis.fetch;
  accounts: AccountDirectory;
  onAccountMoved?: (from: number, to: number) => void;
  onAccountLost?: (userId: UserId) => void;
}

export function buildHeaders(params: {
  account: number | null;
  userId: UserId | null;
  clientMutationId?: string;
  ifMatch?: number;
  hasBody: boolean;
}): Headers {
  const headers = new Headers();
  if (params.account !== null) headers.set(ACCOUNT_HEADER, String(params.account));
  if (params.userId !== null) headers.set(USER_HEADER, params.userId);
  if (params.clientMutationId !== undefined) headers.set(MUTATION_HEADER, params.clientMutationId);
  if (params.ifMatch !== undefined) headers.set(IF_MATCH_HEADER, String(params.ifMatch));
  if (params.hasBody) headers.set("content-type", "application/json");
  return headers;
}

export async function executeWithRetry<T>(
  opts: ApiClientOptions,
  params: {
    account: number;
    userId: UserId | null;
    run: (account: number, userId: UserId | null) => Promise<Response>;
    onSuccess: (res: Response, userId: UserId | null) => Promise<T>;
  },
): Promise<T> {
  const res = await params.run(params.account, params.userId);
  if (res.ok) return params.onSuccess(res, params.userId);
  const apiErr = await parseErrorResponse(res);
  if (res.status === 401 && apiErr.code === "ACCOUNT_NOT_SIGNED_IN" && params.userId !== null) {
    lockUser(params.userId);
    throw apiErr;
  }
  if (res.status === 409 && apiErr.code === "ACCOUNT_MISMATCH" && params.userId !== null) {
    saveOfflineAccounts(await opts.accounts.refresh());
    const movedTo = opts.accounts.indexFor(params.userId);
    if (movedTo === null) {
      opts.onAccountLost?.(params.userId);
      throw apiErr;
    }
    opts.onAccountMoved?.(params.account, movedTo);
    const retryRes = await params.run(movedTo, params.userId);
    if (retryRes.ok) return params.onSuccess(retryRes, params.userId);
    return throwApiError(retryRes, params.userId);
  }
  throw apiErr;
}

async function throwApiError(res: Response, userId: UserId | null): Promise<never> {
  const apiErr = await parseErrorResponse(res);
  if (res.status === 401 && apiErr.code === "ACCOUNT_NOT_SIGNED_IN" && userId !== null) {
    lockUser(userId);
  }
  throw apiErr;
}

export async function parseErrorResponse(res: Response): Promise<ApiError> {
  try {
    const raw: unknown = await res.json();
    const parsed = ApiErrorSchema.safeParse(raw);
    if (parsed.success) {
      const { code, message, requestId, details } = parsed.data.error;
      // The server's text for this code ("Invalid request") says nothing to a user.
      const text = code === "VALIDATION_FAILED" ? validationMessage(details) : message;
      return new ApiError(code, text, { status: res.status, requestId, details });
    }
  } catch {
    // Non-JSON error body; fall back to HTTP status text.
  }
  return new ApiError("HTTP_ERROR", res.statusText || `HTTP ${res.status}`, { status: res.status });
}
