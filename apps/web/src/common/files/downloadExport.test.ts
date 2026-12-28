// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserId } from "@tn/core/contracts";
import { ApiError, api } from "../api/index.ts";
import { toastStore } from "../ui/index.ts";
import { downloadExport } from "./downloadExport.ts";

vi.mock("../api/index.ts", async (original) => ({ ...(await original<typeof import("../api/index.ts")>()), api: vi.fn() }));

const account = { account: 0, userId: UserId.parse("01950000-0000-7000-8000-000000000001") };
const download = vi.fn();
const saved: string[] = [];

beforeEach(() => {
  vi.mocked(api).mockReturnValue({ client: { download } } as unknown as ReturnType<typeof api>);
  URL.createObjectURL = () => "blob:export";
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(`${this.href} ${this.download}`);
  });
});

afterEach(() => {
  saved.length = 0;
  toastStore.clear();
  vi.restoreAllMocks();
});

const toasts = () => toastStore.getState().map((toast) => toast.message);

describe("downloadExport", () => {
  it("saves the file under the server's name and leaves no link behind", async () => {
    download.mockResolvedValue({ blob: new Blob(["zip"]), fileName: "Trip.zip" });
    await downloadExport("/api/v1/x/export", account);
    expect(saved).toEqual(["blob:export Trip.zip"]);
    expect(document.querySelector("a")).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it.each([
    [new ApiError("LIMIT_EXCEEDED", "At most 5 pages", { status: 409 }), "At most 5 pages"],
    [new ApiError("RATE_LIMITED", "Too many requests", { status: 429 }), "Too many exports. Try again in a few minutes."],
    [new ApiError("NETWORK", "terminated", { status: 0 }), "Couldn't export. Try again."],
  ])("tells why it failed: %s", async (error, message) => {
    download.mockRejectedValue(error);
    await downloadExport("/api/v1/x/export", account);
    expect(saved).toEqual([]);
    expect(toasts()).toEqual([message]);
  });
});
