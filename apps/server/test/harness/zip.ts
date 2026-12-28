import { inflateRawSync } from "node:zlib";

/** Test-only: the files of an archive, read through its central directory as unzip does. */
export function readZip(archive: Buffer): Map<string, Buffer> {
  const end = archive.length - 22;
  if (archive.readUInt32LE(end) !== 0x06054b50) throw new Error("the archive has no end record");
  const files = new Map<string, Buffer>();
  let at = archive.readUInt32LE(end + 16);
  for (let i = 0; i < archive.readUInt16LE(end + 10); i += 1) {
    const packed = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const start = local + 30 + archive.readUInt16LE(local + 26);
    files.set(archive.toString("utf8", at + 46, at + 46 + nameLength), inflateRawSync(archive.subarray(start, start + packed)));
    at += 46 + nameLength;
  }
  return files;
}
