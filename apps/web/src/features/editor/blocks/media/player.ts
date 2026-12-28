const MEDIA_ERR_DECODE = 3;
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;

/** Loads only the metadata until play is pressed, and says so when this browser cannot play the file. */
export function preparePlayer(player: HTMLMediaElement, file: { url: string; name: string }): void {
  player.preload = "metadata";
  player.setAttribute("playsinline", "");
  const isVideo = player instanceof HTMLVideoElement;

  player.addEventListener("error", () => {
    const code = player.error?.code;
    // Offline the file may be fine: the player stays as it is.
    if (navigator.onLine === false || (code !== MEDIA_ERR_DECODE && code !== MEDIA_ERR_SRC_NOT_SUPPORTED)) return;
    showNotice(player, `This browser can't play this ${isVideo ? "video" : "audio"} file.`, file);
    player.hidden = true;
  });
  // A video codec the browser lacks is no error when it can play the sound.
  player.addEventListener("loadedmetadata", () => {
    if (isVideo && player.videoWidth === 0) showNotice(player, "This browser can only play the sound of this file.", file);
  });
}

function showNotice(player: HTMLMediaElement, text: string, file: { url: string; name: string }): void {
  // Beside the resize handles' frame, not inside it.
  const place = player.closest(".bn-visual-media-wrapper") ?? player;
  if (place.nextElementSibling?.classList.contains("player-notice") === true) return;
  const link = document.createElement("a");
  // Absolute: the editor's link guard stops relative links.
  link.href = new URL(file.url, location.origin).href;
  link.download = file.name;
  link.textContent = "Download";
  const notice = document.createElement("div");
  notice.className = "player-notice";
  notice.contentEditable = "false";
  notice.append(`${text} `, link);
  place.after(notice);
}
