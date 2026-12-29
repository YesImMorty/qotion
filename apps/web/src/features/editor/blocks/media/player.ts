const MEDIA_ERR_ABORTED = 1;
const MEDIA_ERR_NETWORK = 2;
const MEDIA_ERR_DECODE = 3;
const CHECK_TIMEOUT_MS = 10_000;

export interface PlayerFile {
  url: string;
  name: string;
}

/** Loads only the metadata until play is pressed, and says why when the file cannot be played. */
export function preparePlayer(player: HTMLMediaElement, file: PlayerFile): void {
  player.preload = "metadata";
  player.setAttribute("playsinline", "");
  const isVideo = player instanceof HTMLVideoElement;
  const what = `this ${isVideo ? "video" : "audio"} file`;
  // A passing fault heals with one reload. The next one takes a click or playback, so a failing server is left alone.
  let reloaded = false;
  // Its metadata was read once, so the browser knows the format.
  let opened = false;

  const offerRetry = (text: string): void =>
    replacePlayer(player, text, retryButton(() => {
      reloaded = false;
      reload(player);
    }));

  const onError = async (): Promise<void> => {
    const code = player.error?.code;
    if (code === undefined || code === MEDIA_ERR_ABORTED) return;
    const answer = await askServer(file.url);
    if (answer === "gone") return replacePlayer(player, `${what.replace("this", "This")} isn't available.`);
    if (answer === "signed-out") return offerRetry(`Sign in again to play ${what}.`);
    if (answer === "failed") return offerRetry(`Couldn't load ${what}.`);
    if (!reloaded && code !== MEDIA_ERR_DECODE) {
      reloaded = true;
      return reload(player);
    }
    if (code === MEDIA_ERR_NETWORK || (opened && code !== MEDIA_ERR_DECODE)) return offerRetry(`Couldn't load ${what}.`);
    replacePlayer(player, `This browser can't play ${what}.`, downloadLink(file));
  };

  player.addEventListener("error", () => void onError());
  player.addEventListener("playing", () => {
    reloaded = false;
  });
  // A video codec the browser lacks is no error when it can play the sound.
  player.addEventListener("loadedmetadata", () => {
    opened = true;
    if (isVideo && player.videoWidth === 0) showNotice(player, "This browser can only play the sound of this file.", downloadLink(file));
  });
}

type Answer = "ok" | "signed-out" | "gone" | "failed";

/** A media error does not tell a server that is down from a file the browser cannot play, so ask for the headers. */
async function askServer(url: string): Promise<Answer> {
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    // With S3 storage a file that is no known video or audio is a redirect.
    if (res.ok || res.type === "opaqueredirect") return "ok";
    if (res.status === 401) return "signed-out";
    return res.status === 404 ? "gone" : "failed";
  } catch {
    return "failed";
  }
}

function reload(player: HTMLMediaElement): void {
  const at = player.currentTime;
  noticeOf(player)?.remove();
  player.hidden = false;
  player.load();
  if (at > 0) player.currentTime = at;
}

function replacePlayer(player: HTMLMediaElement, text: string, action?: HTMLElement): void {
  showNotice(player, text, action);
  player.hidden = true;
}

function showNotice(player: HTMLMediaElement, text: string, action?: HTMLElement): void {
  noticeOf(player)?.remove();
  const notice = document.createElement("div");
  notice.className = "player-notice";
  notice.contentEditable = "false";
  notice.append(...(action === undefined ? [text] : [`${text} `, action]));
  placeOf(player).after(notice);
}

function noticeOf(player: HTMLMediaElement): Element | null {
  const next = placeOf(player).nextElementSibling;
  return next?.classList.contains("player-notice") === true ? next : null;
}

/** Beside the resize handles' frame, not inside it. */
const placeOf = (player: HTMLMediaElement): Element => player.closest(".bn-visual-media-wrapper") ?? player;

function retryButton(onRetry: () => void): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Try again";
  button.addEventListener("click", onRetry);
  return button;
}

function downloadLink(file: PlayerFile): HTMLElement {
  const link = document.createElement("a");
  // Absolute: the editor's link guard stops relative links.
  link.href = new URL(file.url, location.origin).href;
  link.download = file.name;
  link.textContent = "Download";
  return link;
}
