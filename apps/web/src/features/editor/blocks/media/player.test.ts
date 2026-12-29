// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preparePlayer } from "./player.ts";
import { uploadedOnly } from "./playerBlocks.ts";

const PATH = "/api/v1/files/01950000-0000-7000-8000-000000000040";
const FILE = { url: PATH, name: "clip.mov" };

const DECODE = 3;
const NETWORK = 2;
const NOT_SUPPORTED = 4;

/** What the server answers when asked about the file, one status per question, the last one from then on. */
const head = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const load = vi.fn();

function answer(...statuses: number[]): void {
  head.mockImplementation(async () => {
    const status = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
    if (status === 0) throw new TypeError("Failed to fetch");
    return new Response(null, { status });
  });
}

beforeEach(() => {
  answer(200);
  vi.stubGlobal("fetch", head);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(load);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  head.mockReset();
  load.mockReset();
});

function mount<K extends "video" | "audio">(tag: K): HTMLElementTagNameMap[K] {
  const player = document.createElement(tag);
  document.body.append(player);
  preparePlayer(player, FILE);
  return player;
}

/** One failed load; resolves when the player has made up its mind. */
async function fail(player: HTMLMediaElement, code: number): Promise<void> {
  Object.defineProperty(player, "error", { configurable: true, value: { code } });
  player.dispatchEvent(new Event("error"));
  await new Promise((resolve) => setTimeout(resolve));
}

const notice = (): Element | null => document.querySelector(".player-notice");
const tryAgain = (): HTMLButtonElement | null => notice()?.querySelector("button") ?? null;

describe("preparePlayer", () => {
  it("loads the metadata only and never starts by itself", () => {
    const player = mount("video");
    expect([player.preload, player.autoplay]).toEqual(["metadata", false]);
  });

  it.each(["video", "audio"] as const)("a %s the browser cannot decode gives way to one message with a download link", async (tag) => {
    const player = mount(tag);
    await fail(player, NOT_SUPPORTED);
    expect([load.mock.calls.length, player.hidden, notice()]).toEqual([1, false, null]);
    await fail(player, NOT_SUPPORTED);
    await fail(player, NOT_SUPPORTED);
    expect([load.mock.calls.length, player.hidden]).toEqual([1, true]);
    expect(document.querySelectorAll(".player-notice")).toHaveLength(1);
    expect(notice()?.textContent).toBe(`This browser can't play this ${tag} file. Download`);
    const link = notice()?.querySelector("a");
    expect([link?.href, link?.download]).toEqual([`${location.origin}${PATH}`, "clip.mov"]);
    expect(head).toHaveBeenLastCalledWith(PATH, expect.objectContaining({ method: "HEAD", redirect: "manual" }));
  });

  it("broken data is reported at once: loading it again would not help", async () => {
    await fail(mount("video"), DECODE);
    expect(load).not.toHaveBeenCalled();
    expect(notice()?.textContent).toContain("can't play this video file");
  });

  it("one failed answer heals by itself, and playing earns another such reload", async () => {
    const player = mount("video");
    player.currentTime = 12;
    await fail(player, NETWORK);
    expect([load.mock.calls.length, notice(), player.currentTime]).toEqual([1, null, 12]);
    player.dispatchEvent(new Event("playing"));
    await fail(player, NETWORK);
    expect([load.mock.calls.length, notice()]).toEqual([2, null]);
    await fail(player, NETWORK);
    expect(load).toHaveBeenCalledTimes(2);
    expect(notice()?.textContent).toBe("Couldn't load this video file. Try again");
  });

  it.each([502, 429, 0])("a server that is down (%i) is not blamed on the file, and Try again loads it", async (status) => {
    answer(status, 200);
    const player = mount("video");
    await fail(player, NOT_SUPPORTED);
    expect([load.mock.calls.length, player.hidden]).toEqual([0, true]);
    expect(notice()?.textContent).toBe("Couldn't load this video file. Try again");
    tryAgain()?.click();
    expect([load.mock.calls.length, player.hidden, notice()]).toEqual([1, false, null]);
  });

  it("asks once per failure and does not reload while the server stays down", async () => {
    answer(503);
    const player = mount("audio");
    await fail(player, NOT_SUPPORTED);
    tryAgain()?.click();
    await fail(player, NOT_SUPPORTED);
    expect([head.mock.calls.length, load.mock.calls.length]).toEqual([2, 1]);
    expect(document.querySelectorAll(".player-notice")).toHaveLength(1);
  });

  it("a file that played before is not called unsupported", async () => {
    const player = mount("audio");
    player.dispatchEvent(new Event("loadedmetadata"));
    await fail(player, NOT_SUPPORTED);
    await fail(player, NOT_SUPPORTED);
    expect(notice()?.textContent).toBe("Couldn't load this audio file. Try again");
  });

  it("signed out: says so and offers another try", async () => {
    answer(401);
    await fail(mount("video"), NOT_SUPPORTED);
    expect(notice()?.textContent).toBe("Sign in again to play this video file. Try again");
    expect(tryAgain()).not.toBeNull();
  });

  it("a deleted file offers neither a download nor another try", async () => {
    answer(404);
    await fail(mount("video"), NOT_SUPPORTED);
    expect(notice()?.textContent).toBe("This video file isn't available.");
    expect(notice()?.querySelector("a, button")).toBeNull();
  });

  it("says so when only the sound of a video plays", () => {
    const player = mount("video");
    player.dispatchEvent(new Event("loadedmetadata"));
    expect(player.hidden).toBe(false);
    expect(notice()?.textContent).toContain("only play the sound");
  });
});

describe("uploadedOnly", () => {
  const parse = uploadedOnly((element) => ({ url: element.getAttribute("src") ?? undefined, name: "a" }));
  const video = (src: string): HTMLElement => {
    const element = document.createElement("video");
    element.setAttribute("src", src);
    return element;
  };

  it("takes over an uploaded file, not a video on another site", () => {
    expect(parse(video(`${location.origin}${PATH}`))).toEqual({ url: PATH, name: "a" });
    expect(parse(video(PATH))).toEqual({ url: PATH, name: "a" });
    for (const src of ["https://example.com/a.mp4", `https://example.com${PATH}`, "", "javascript:1"]) expect(parse(video(src))).toBeUndefined();
  });
});
