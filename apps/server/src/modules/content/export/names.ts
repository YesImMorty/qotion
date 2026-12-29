const MAX_NAME_BYTES = 120;
const MAX_EXTENSION = 12;

const UNTITLED = "Untitled";
/** Refused by Windows whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i;
/** Characters some file system refuses, and the direction overrides that disguise an extension. */
// eslint-disable-next-line no-control-regex -- control characters are what it looks for
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g;

/** A title as one file or folder name that macOS, Windows and Linux all accept. */
export function safeName(title: string, { fallback = UNTITLED, maxLength = MAX_NAME_BYTES } = {}): string {
  const clean = title.normalize("NFC").replace(UNSAFE, "-").replace(/\s+/g, " ").replace(/^[. ]+/, "");
  const name = trimEnd(clip(clean, maxLength));
  // A title of slashes only says nothing.
  if (/^-*$/.test(name)) return fallback;
  return RESERVED.test(name) ? `_${name}` : name;
}

/** An uploaded file's name, split so that a suffix lands before the extension. */
export function safeFileName(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot) : "";
  if (extension.length > MAX_EXTENSION || !/^\.[\p{L}\p{N}_-]+$/u.test(extension)) return { stem: safeName(name, { fallback: "file" }), extension: "" };
  return { stem: safeName(name.slice(0, dot), { fallback: "file" }), extension };
}

export type ClaimName = (stem: string, extensions: readonly string[]) => string;

/**
 * Gives each stem a name free with all of its extensions, on file systems that ignore case too: a second "Plan"
 * becomes "Plan 2".
 */
export function createNameClaims(reserved: readonly string[] = []): ClaimName {
  const taken = new Set(reserved.map(fold));
  const next = new Map<string, number>();
  return (stem, extensions) => {
    const key = fold(stem);
    for (let n = next.get(key) ?? 1; ; n += 1) {
      const name = n === 1 ? stem : `${stem} ${n}`;
      const wanted = extensions.map((extension) => fold(name + extension));
      if (wanted.some((path) => taken.has(path))) continue;
      for (const path of wanted) taken.add(path);
      next.set(key, n + 1);
      return name;
    }
  };
}

const fold = (name: string): string => name.normalize("NFC").toUpperCase();

const trimEnd = (name: string): string => name.replace(/[. ]+$/, "");

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Cuts between whole characters, so an emoji is never split. */
function clip(name: string, maxLength: number): string {
  if (Buffer.byteLength(name) <= MAX_NAME_BYTES && name.length <= maxLength) return name;
  let out = "";
  let bytes = 0;
  for (const { segment } of graphemes.segment(name)) {
    bytes += Buffer.byteLength(segment);
    if (bytes > MAX_NAME_BYTES || out.length + segment.length > maxLength) break;
    out += segment;
  }
  return out;
}
