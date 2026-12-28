import { parseDateValue, type FileId, type PropertyDefParsed, type Row, type RowId, type UserId } from "@tn/core/contracts";
import { filesOf, formatValue, getValue, schemaOf } from "@tn/core/domain";
import { toQueryRow } from "../schema/read.ts";

/** Excel reads a file without it as its local 8-bit encoding. */
export const CSV_BOM = "\uFEFF";

export function csvLine(cells: readonly string[]): string {
  return `${cells.map((cell) => quoted(inert(cell))).join(",")}\r\n`;
}

const quoted = (cell: string): string => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

/** A spreadsheet would run a cell that starts like a formula; a plain negative number is no formula. */
function inert(cell: string): string {
  return /^[=+\-@\t\r\n]/.test(cell) && !/^-\d+(\.\d+)?%?$/.test(cell) ? `'${cell}` : cell;
}

export type CellContext = {
  people: ReadonlyMap<UserId, string>;
  /** Titles of the linked rows the reader may see. */
  related: ReadonlyMap<RowId, string>;
  file(fileId: FileId): Promise<string | null>;
};

export async function rowCells(defs: readonly PropertyDefParsed[], row: Row, ctx: CellContext): Promise<string[]> {
  const schema = schemaOf(defs);
  const source = { ...toQueryRow(row), ...(row.rollups === undefined ? {} : { computed: row.rollups }) };
  const cells: string[] = [];
  for (const def of defs) cells.push(await cellText(def, getValue(source, def.id, schema), ctx));
  return cells;
}

/** As the table shows it, except where a spreadsheet needs the plain value. */
async function cellText(def: PropertyDefParsed, value: unknown, ctx: CellContext): Promise<string> {
  switch (def.type) {
    case "number":
      return typeof value === "number" && def.config.format !== "percent" ? String(value) : formatValue(def, value, { zone: "UTC" });
    case "checkbox":
      return value === true ? "Yes" : "No";
    case "date":
    case "created_time":
    case "last_edited_time": {
      const date = parseDateValue(value);
      return date === null ? "" : [date.start, ...(date.end === undefined ? [] : [date.end])].join("/");
    }
    case "files":
      return filesCell(value, ctx);
    default:
      return formatValue(def, value, { zone: "UTC", people: ctx.people, related: ctx.related });
  }
}

async function filesCell(value: unknown, ctx: CellContext): Promise<string> {
  const parts: string[] = [];
  for (const item of filesOf(value)) parts.push(item.kind === "link" ? item.url : ((await ctx.file(item.fileId)) ?? item.name));
  return parts.join(", ");
}
