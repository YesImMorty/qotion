import { CollectionId, PageId, UserId, type FileId } from "@tn/core/contracts";
import type { ServerBlock, ServerPartialBlock } from "../blocks/convert.ts";
import { fileIdFromUrl } from "../derive/block-text.ts";

/** Where the things a body points at are found once it has left Qotion. */
export type PortableLinks = {
  /** Null when the reader may not have the file. */
  file(fileId: FileId): Promise<string | null>;
  /** `href` is null for a page that is not part of the export; the whole answer is null for one the reader may not see. */
  page(pageId: PageId): Promise<{ title: string; href: string | null } | null>;
  person(userId: UserId): string;
  /** The page an address of this Qotion opens. */
  pageIdOf(href: string): PageId | null;
};

type Inline = Extract<ServerBlock["content"], readonly unknown[]>[number];
type Text = Extract<Inline, { type: "text" }>;

const text = (value: string): Text => ({ type: "text", text: value, styles: {} });

/** Without a target the label stays as plain text. */
function linkOr(label: string, href: string | null): Inline {
  if (href === null) return text(label);
  // The Markdown writer leaves brackets in a link's text as they are.
  return { type: "link", href, content: [text(label.replace(/[[\]]/g, "\\$&"))] };
}

/** The blocks with uploaded files, page links and people written so that they read outside Qotion. */
export async function toPortableBlocks(blocks: readonly ServerBlock[], links: PortableLinks): Promise<ServerPartialBlock[]> {
  const out: ServerPartialBlock[] = [];
  for (const block of blocks) {
    out.push({ ...(await portableBlock(block, links)), children: await toPortableBlocks(block.children, links) });
  }
  return out;
}

async function portableBlock(block: ServerBlock, links: PortableLinks): Promise<ServerPartialBlock> {
  if (block.type === "image") return portableImage(block, links);
  if (block.type === "file" || block.type === "video" || block.type === "audio") return portableFile(block, links);
  if (block.type === "databaseView") {
    const id = CollectionId.safeParse(block.props.databaseId);
    const page = id.success ? await links.page(PageId.parse(id.data)) : null;
    return page === null ? paragraph() : paragraph(linkOr(page.title, page.href));
  }
  if (block.type === "table") return { ...block, content: await portableTable(block.content, links) };
  if (block.type === "codeBlock" || block.type === "divider") return block;
  if (Array.isArray(block.content)) return { ...block, content: await portableInline(block.content, links) };
  return block;
}

const paragraph = (...content: Inline[]): ServerPartialBlock => ({ type: "paragraph", content });

async function fileHref(url: string, links: PortableLinks): Promise<string | null> {
  const fileId = fileIdFromUrl(url);
  if (fileId !== null) return links.file(fileId);
  return url === "" ? null : url;
}

const UNNAMED = { file: "File", video: "Video", audio: "Audio" } as const;

async function portableFile(block: Extract<ServerBlock, { type: keyof typeof UNNAMED }>, links: PortableLinks): Promise<ServerPartialBlock> {
  const caption = "caption" in block.props ? block.props.caption : "";
  return paragraph(linkOr(caption || block.props.name || UNNAMED[block.type], await fileHref(block.props.url, links)));
}

/** The caption is the picture's text: the Markdown writer would turn it into an HTML figure. */
async function portableImage(block: Extract<ServerBlock, { type: "image" }>, links: PortableLinks): Promise<ServerPartialBlock> {
  const { url, caption, name } = block.props;
  const label = caption || name;
  const href = await fileHref(url, links);
  if (href === null) return paragraph(text(label || "Image"));
  return { ...block, props: { ...block.props, url: href, name: label.replace(/[[\]]/g, "\\$&"), caption: "" } };
}

type Table = Extract<ServerBlock, { type: "table" }>["content"];

async function portableTable(table: Table, links: PortableLinks): Promise<Table> {
  const rows: Table["rows"] = [];
  for (const row of table.rows) {
    const cells: Exclude<(typeof row.cells)[number], readonly unknown[]>[] = [];
    for (const cell of row.cells) if ("props" in cell) cells.push({ ...cell, content: await portableInline(cell.content, links) });
    rows.push({ ...row, cells });
  }
  return { ...table, rows };
}

async function portableInline(content: readonly Inline[], links: PortableLinks): Promise<Inline[]> {
  const out: Inline[] = [];
  for (const item of content) out.push(await portableItem(item, links));
  return out;
}

async function portableItem(item: Inline, links: PortableLinks): Promise<Inline> {
  if ("href" in item) {
    const pageId = links.pageIdOf(item.href);
    const page = pageId === null ? null : await links.page(pageId);
    return page === null || page.href === null ? item : { ...item, href: page.href };
  }
  if (!("props" in item)) return item;
  if ("userId" in item.props) {
    const userId = UserId.safeParse(item.props.userId);
    return text(`@${userId.success ? links.person(userId.data) : "someone"}`);
  }
  if ("pageId" in item.props) {
    const id = PageId.safeParse(item.props.pageId);
    const page = id.success ? await links.page(id.data) : null;
    return page === null ? item : linkOr(page.title, page.href);
  }
  return item;
}
