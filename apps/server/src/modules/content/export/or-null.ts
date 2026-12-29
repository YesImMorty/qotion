import { AppError } from "../../../errors.ts";

/** Null for what the reader cannot see, or what went away since the export began. */
export async function orNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (err) {
    if (err instanceof AppError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) return null;
    throw err;
  }
}
