import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createDeflateRaw } from "node:zlib";
import { AppError } from "../../../errors.ts";
import { orNull } from "./or-null.ts";

/** Data that turns out to be gone (`orNull`) before its first byte leaves the entry out. */
export type ZipEntry = { name: string; data: AsyncIterable<Uint8Array> };

export type ZipOptions = { modifiedAt: Date; maxBytes: number };

const VERSION = 20;
/** Bit 3: sizes follow the data. Bit 11: names are UTF-8. */
const FLAGS = 0x0808;
const DEFLATE = 8;
/** Made on Unix: from any other system `unzip` re-encodes the names and garbles all but Latin ones. */
const MADE_BY = (3 << 8) | VERSION;
/** A regular file, rw-r--r--. */
const MODE = 0o100644;
/** Beyond these an archive needs zip64. */
const MAX_ENTRIES = 0xffff;
const MAX_OFFSET = 0xffffffff;

type Written = { name: string; crc: number; size: number; packed: number; offset: number };

/** Writes a ZIP as its entries are read, one at a time, so nothing is held but the list of names. */
export async function* zipStream(entries: AsyncIterable<ZipEntry>, options: ZipOptions): AsyncGenerator<Buffer> {
  const stamp = dosTime(options.modifiedAt);
  const written: Written[] = [];
  let offset = 0;
  let total = 0;
  for await (const entry of entries) {
    const item: Written = { name: entry.name, crc: 0, size: 0, packed: 0, offset };
    const packed = deflated(entry.data, (raw) => {
      item.crc = crc32(raw, item.crc);
      item.size += raw.length;
      total += raw.length;
      if (total > options.maxBytes) throw new AppError("LIMIT_EXCEEDED", "The export is too large");
    });
    // Read before the header is sent: after it the entry could no longer be left out.
    const first = await orNull(packed.next());
    if (first === null) continue;
    const header = localHeader(item.name, stamp);
    try {
      yield header;
      for (let chunk = first; chunk.done !== true; chunk = await packed.next()) {
        item.packed += chunk.value.length;
        yield chunk.value;
      }
    } finally {
      await packed.return(undefined);
    }
    const descriptor = dataDescriptor(item);
    yield descriptor;
    offset += header.length + item.packed + descriptor.length;
    written.push(item);
    if (written.length > MAX_ENTRIES || offset > MAX_OFFSET) throw new AppError("LIMIT_EXCEEDED", "The export is too large");
  }
  let directorySize = 0;
  for (const item of written) {
    const header = centralHeader(item, stamp);
    directorySize += header.length;
    yield header;
  }
  yield endOfDirectory(written.length, directorySize, offset);
}

async function* deflated(data: AsyncIterable<Uint8Array>, onRaw: (chunk: Uint8Array) => void): AsyncGenerator<Buffer> {
  const packer = createDeflateRaw();
  async function* counted(): AsyncGenerator<Uint8Array> {
    for await (const chunk of data) {
      onRaw(chunk);
      yield chunk;
    }
  }
  const fed = pipeline(Readable.from(counted()), packer);
  // The loop below throws the same failure.
  fed.catch(() => undefined);
  for await (const chunk of packer) yield Buffer.from(chunk);
  await fed;
}

type DosTime = { time: number; date: number };

function dosTime(at: Date): DosTime {
  const year = Math.max(0, at.getUTCFullYear() - 1980);
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
    date: (year << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  };
}

function localHeader(entryName: string, stamp: DosTime): Buffer {
  const name = Buffer.from(entryName);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(VERSION, 4);
  h.writeUInt16LE(FLAGS, 6);
  h.writeUInt16LE(DEFLATE, 8);
  h.writeUInt16LE(stamp.time, 10);
  h.writeUInt16LE(stamp.date, 12);
  h.writeUInt16LE(name.length, 26);
  return Buffer.concat([h, name]);
}

function dataDescriptor({ crc, packed, size }: Written): Buffer {
  const h = Buffer.alloc(16);
  h.writeUInt32LE(0x08074b50, 0);
  h.writeUInt32LE(crc, 4);
  h.writeUInt32LE(packed, 8);
  h.writeUInt32LE(size, 12);
  return h;
}

function centralHeader({ name: entryName, crc, packed, size, offset }: Written, stamp: DosTime): Buffer {
  const name = Buffer.from(entryName);
  const h = Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50, 0);
  h.writeUInt16LE(MADE_BY, 4);
  h.writeUInt16LE(VERSION, 6);
  h.writeUInt16LE(FLAGS, 8);
  h.writeUInt16LE(DEFLATE, 10);
  h.writeUInt16LE(stamp.time, 12);
  h.writeUInt16LE(stamp.date, 14);
  h.writeUInt32LE(crc, 16);
  h.writeUInt32LE(packed, 20);
  h.writeUInt32LE(size, 24);
  h.writeUInt16LE(name.length, 28);
  h.writeUInt16LE(MODE, 40);
  h.writeUInt32LE(offset, 42);
  return Buffer.concat([h, name]);
}

function endOfDirectory(entries: number, size: number, offset: number): Buffer {
  const h = Buffer.alloc(22);
  h.writeUInt32LE(0x06054b50, 0);
  h.writeUInt16LE(entries, 8);
  h.writeUInt16LE(entries, 10);
  h.writeUInt32LE(size, 12);
  h.writeUInt32LE(offset, 16);
  return h;
}
