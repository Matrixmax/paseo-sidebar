import fs from "node:fs";

/**
 * Copies a provider session file (JSONL) to `dst`. The parent agent may be writing to it right now,
 * so a half-written last line is dropped: the CLI would otherwise fail to load the copy.
 */
export function snapshotSession(src: string, dst: string): void {
  const buf = fs.readFileSync(src);
  let end = buf.length;
  if (end > 0 && buf[end - 1] !== 0x0a) {
    const lastNewline = buf.lastIndexOf(0x0a);
    if (lastNewline >= 0) end = lastNewline + 1;
  }
  fs.writeFileSync(dst, buf.subarray(0, end));
}
