// Page body (Yjs) schema (v2 adds the `pageMention` inline, v3 merges root block groups, v4 adds the `callout` block, v5 the `dateMention` inline, v6 the `video` and `audio` blocks). Block type and prop names are permanent (team-notes-coding §5); additions bump
// DOC_SCHEMA_VERSION only when an old reader would misrender them.
export const DOC_SCHEMA_VERSION = 6;

/** The schema version that added a node; the ones missing here are in v1. A new block or inline type goes here too. */
export const DOC_NODE_SINCE: ReadonlyMap<string, number> = new Map([
  ["pageMention", 2],
  ["callout", 4],
  ["dateMention", 5],
  ["video", 6],
  ["audio", 6],
]);

// Name of the Y.XmlFragment that holds the BlockNote document inside a page's Y.Doc.
export const DOC_FRAGMENT = "document-store";

export const BLOCK_TYPES = [
  "paragraph",
  "heading",
  "quote",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "codeBlock",
  "divider",
  "table",
  "image",
  "file",
  "video",
  "audio",
  "databaseView",
  "callout",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
