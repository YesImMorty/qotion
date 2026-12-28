import { defaultBlockSpecs } from "@blocknote/core";
import { isUploadedFileUrl } from "@tn/core/contracts";
import { preparePlayer } from "./player.ts";
import "./Player.css";

// BlockNote's own video and audio blocks, limited to files uploaded here.
const { audio, video } = defaultBlockSpecs;

export const videoBlock = {
  ...video,
  implementation: {
    ...video.implementation,
    parse: uploadedOnly(video.implementation.parse),
    render: withPlayer(video.implementation.render),
  },
};

export const audioBlock = {
  ...audio,
  implementation: {
    ...audio.implementation,
    parse: uploadedOnly(audio.implementation.parse),
    render: withPlayer(audio.implementation.render),
  },
};

type Parsed = Record<string, unknown> | undefined;

/** Pasted HTML: a video or audio on another site is not taken over as a block. */
export function uploadedOnly<P extends Parsed>(parse: ((element: HTMLElement) => P) | undefined): (element: HTMLElement) => P | undefined {
  return (element) => {
    const props = parse?.(element);
    const url = props?.["url"];
    // The element's `src` property is absolute.
    const path = typeof url === "string" && url.startsWith(`${location.origin}/`) ? url.slice(location.origin.length) : url;
    return props === undefined || typeof path !== "string" || !isUploadedFileUrl(path) ? undefined : { ...props, url: path };
  };
}

interface PlayerBlock {
  props: { url: string; name: string };
}

function withPlayer<This, B extends PlayerBlock, E, V extends { dom: HTMLElement | DocumentFragment }>(
  render: ((this: This, block: B, editor: E) => V) | undefined,
) {
  if (render === undefined) throw new Error("BlockNote's media blocks have a render");
  return function (this: This, block: B, editor: E): V {
    const { url } = block.props;
    // A peer can write anything into the shared document.
    const shown = url === "" || isUploadedFileUrl(url) ? block : { ...block, props: { ...block.props, url: "" } };
    const view = render.call(this, shown, editor);
    const player = view.dom.querySelector<HTMLMediaElement>("video, audio");
    if (player !== null) preparePlayer(player, shown.props);
    return view;
  };
}
