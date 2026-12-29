import { Readable } from "node:stream";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { readZip } from "../../../../test/harness/zip.ts";
import { AppError } from "../../../errors.ts";
import { zipStream, type ZipEntry } from "./zip.ts";

async function* chunks(...parts: string[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield Buffer.from(part);
}

async function* entries(...list: ZipEntry[]): AsyncGenerator<ZipEntry> {
  yield* list;
}

async function collect(source: AsyncIterable<Buffer>): Promise<Buffer> {
  const out: Buffer[] = [];
  for await (const chunk of source) out.push(chunk);
  return Buffer.concat(out);
}

const options = { modifiedAt: FIXED_NOW, maxBytes: 1_000_000 };

describe("zipStream", () => {
  it("reads back unchanged, with empty files, many chunks and names in any alphabet", async () => {
    const archive = await collect(
      zipStream(
        entries(
          { name: "Папка/🚀.md", data: chunks("one ", "two ", "three") },
          { name: "empty.md", data: chunks() },
          { name: "big.txt", data: chunks(...Array.from({ length: 50 }, () => "x".repeat(5_000))) },
        ),
        options,
      ),
    );
    const files = readZip(archive);
    expect([...files.keys()]).toEqual(["Папка/🚀.md", "empty.md", "big.txt"]);
    expect(files.get("Папка/🚀.md")?.toString()).toBe("one two three");
    expect(files.get("empty.md")?.length).toBe(0);
    expect(files.get("big.txt")?.length).toBe(250_000);
    const directory = archive.readUInt32LE(archive.length - 6);
    expect(archive.readUInt32LE(directory + 16)).toBe(crc32("one two three"));
    expect(archive.readUInt8(directory + 5)).toBe(3);
    expect(archive.readUInt16LE(directory + 40)).toBe(0o100644);
  });

  it("asks for an entry only once the one before it is written", async () => {
    const asked: string[] = [];
    async function* lazy(): AsyncGenerator<ZipEntry> {
      for (const name of ["a", "b"]) {
        asked.push(name);
        yield { name, data: chunks("x") };
      }
    }
    const stream = zipStream(lazy(), options);
    await stream.next();
    expect(asked).toEqual(["a"]);
    await stream.return(undefined);
  });

  it("leaves out an entry whose data is gone before its first byte", async () => {
    const gone = new Readable({
      read() {
        this.destroy(new AppError("NOT_FOUND"));
      },
    });
    const archive = await collect(zipStream(entries({ name: "a", data: chunks("x") }, { name: "gone", data: gone }, { name: "b", data: chunks("y") }), options));
    expect([...readZip(archive).keys()]).toEqual(["a", "b"]);
  });

  it("holds next to nothing for the entries already written", async () => {
    setFlagsFromString("--expose-gc");
    const collectGarbage: () => void = runInNewContext("gc");
    const held = async (): Promise<number> => {
      for (let i = 0; i < 3; i += 1) {
        collectGarbage();
        await new Promise((resolve) => setImmediate(resolve));
      }
      return process.memoryUsage().arrayBuffers;
    };
    const before = await held();
    let after = Number.POSITIVE_INFINITY;
    async function* many(): AsyncGenerator<ZipEntry> {
      for (let i = 0; i < 2_000; i += 1) yield { name: `Page ${i}.md`, data: chunks("small") };
      after = await held();
    }
    for await (const chunk of zipStream(many(), options)) expect(chunk.length).toBeGreaterThan(0);
    expect(after - before).toBeLessThan(5_000_000);
  });

  it("stops at the size limit", async () => {
    const run = collect(zipStream(entries({ name: "a", data: chunks("x".repeat(60), "x".repeat(60)) }), { ...options, maxBytes: 100 }));
    await expect(run).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
  });

  it("fails when an entry's data fails, and releases the data when the reader leaves", async () => {
    async function* broken(): AsyncGenerator<Uint8Array> {
      yield Buffer.from("x");
      throw new Error("disk gone");
    }
    await expect(collect(zipStream(entries({ name: "a", data: broken() }), options))).rejects.toThrow("disk gone");

    let released: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => (released = resolve));
    async function* endless(): AsyncGenerator<Uint8Array> {
      try {
        for (;;) yield Buffer.alloc(100_000, 1);
      } finally {
        released();
      }
    }
    const stream = zipStream(entries({ name: "a", data: endless() }), { ...options, maxBytes: Number.MAX_SAFE_INTEGER });
    await stream.next();
    await stream.next();
    await stream.return(undefined);
    await closed;
  });
});
