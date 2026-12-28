// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { preparePlayer } from "./player.ts";
import { uploadedOnly } from "./playerBlocks.ts";

const PATH = "/api/v1/files/01950000-0000-7000-8000-000000000040";
const FILE = { url: PATH, name: "clip.mov" };

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function mount<K extends "video" | "audio">(tag: K): HTMLElementTagNameMap[K] {
  const player = document.createElement(tag);
  document.body.append(player);
  preparePlayer(player, FILE);
  return player;
}

function fail(player: HTMLMediaElement, code: number): void {
  Object.defineProperty(player, "error", { configurable: true, value: { code } });
  player.dispatchEvent(new Event("error"));
}

const notice = (): Element | null => document.querySelector(".player-notice");

describe("preparePlayer", () => {
  it("loads the metadata only and never starts by itself", () => {
    const player = mount("video");
    expect([player.preload, player.autoplay]).toEqual(["metadata", false]);
  });

  it.each(["video", "audio"] as const)("a %s the browser cannot decode gives way to one message with a download link", (tag) => {
    const player = mount(tag);
    fail(player, 4);
    fail(player, 4);
    expect(player.hidden).toBe(true);
    expect(document.querySelectorAll(".player-notice")).toHaveLength(1);
    expect(notice()?.textContent).toBe(`This browser can't play this ${tag} file. Download`);
    const link = notice()?.querySelector("a");
    expect([link?.href, link?.download]).toEqual([`${location.origin}${PATH}`, "clip.mov"]);
  });

  it("a dropped connection keeps the player", () => {
    const player = mount("video");
    fail(player, 2);
    vi.stubGlobal("navigator", { onLine: false });
    fail(player, 4);
    expect([player.hidden, notice()]).toEqual([false, null]);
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
