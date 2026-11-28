// A minimal ZIP reader for GTFS archives: lists the entries from the central directory and streams
// one of them, inflated, without loading the archive (Île-de-France's is over 200 MB) in memory.
// Handles stored and deflated entries, and ZIP64 sizes and offsets.

import { open, type FileHandle } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInflateRaw } from "node:zlib";
import { Readable } from "node:stream";

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
}

const EOCD = 0x06054b50;
const ZIP64_EOCD = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

async function read(fh: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await fh.read(buf, 0, length, position);
  return buf.subarray(0, bytesRead);
}

/** Every file in the archive, by name. */
export async function listZip(path: string): Promise<Map<string, ZipEntry>> {
  const fh = await open(path, "r");
  try {
    const { size } = await fh.stat();
    // The end-of-central-directory record is in the last 64 KB (22 bytes + a comment of up to 65535).
    const tailLength = Math.min(size, 22 + 65535);
    const tail = await read(fh, size - tailLength, tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("Not a ZIP file");
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    // ZIP64: the real values are in the ZIP64 end record, found through its locator just before.
    if (eocd >= 20 && tail.readUInt32LE(eocd - 20) === ZIP64_LOCATOR) {
      const at = Number(tail.readBigUInt64LE(eocd - 20 + 8));
      const rec = await read(fh, at, 56);
      if (rec.readUInt32LE(0) === ZIP64_EOCD) {
        count = Number(rec.readBigUInt64LE(32));
        cdSize = Number(rec.readBigUInt64LE(40));
        cdOffset = Number(rec.readBigUInt64LE(48));
      }
    }
    const cd = await read(fh, cdOffset, cdSize);
    const entries = new Map<string, ZipEntry>();
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== CENTRAL) throw new Error("Corrupt ZIP central directory");
      const method = cd.readUInt16LE(p + 10);
      let compressedSize = cd.readUInt32LE(p + 20);
      let entrySize = cd.readUInt32LE(p + 24);
      const nameLength = cd.readUInt16LE(p + 28);
      const extraLength = cd.readUInt16LE(p + 30);
      const commentLength = cd.readUInt16LE(p + 32);
      let offset = cd.readUInt32LE(p + 42);
      const name = cd.toString("utf8", p + 46, p + 46 + nameLength);
      // ZIP64 extra field: the 64-bit values, in this order, for those set to 0xFFFFFFFF.
      let e = p + 46 + nameLength;
      const end = e + extraLength;
      while (e + 4 <= end) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          if (entrySize === 0xffffffff) (entrySize = Number(cd.readBigUInt64LE(q))), (q += 8);
          if (compressedSize === 0xffffffff) (compressedSize = Number(cd.readBigUInt64LE(q))), (q += 8);
          if (offset === 0xffffffff) offset = Number(cd.readBigUInt64LE(q));
        }
        e += 4 + len;
      }
      // GTFS files are sometimes inside a folder: they are found by their base name.
      const base = name.split("/").pop()!;
      if (base && !name.endsWith("/")) entries.set(base, { name, method, compressedSize, size: entrySize, offset });
      p = end + commentLength;
    }
    return entries;
  } finally {
    await fh.close();
  }
}

/** The entry's contents, inflated. */
export async function openEntry(path: string, entry: ZipEntry): Promise<Readable> {
  const fh = await open(path, "r");
  let header: Buffer;
  try {
    header = await read(fh, entry.offset, 30);
  } finally {
    await fh.close();
  }
  if (header.readUInt32LE(0) !== LOCAL) throw new Error(`Corrupt ZIP entry ${entry.name}`);
  // The local header's own name and extra lengths (they may differ from the central directory's).
  const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  if (entry.compressedSize === 0) return Readable.from([]);
  const raw = createReadStream(path, { start, end: start + entry.compressedSize - 1, highWaterMark: 1 << 20 });
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error(`${entry.name}: unsupported ZIP compression (${entry.method})`);
  const inflate = createInflateRaw({ chunkSize: 1 << 20 });
  raw.on("error", (err) => inflate.destroy(err));
  return raw.pipe(inflate);
}
