import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EXTRA_DIRS = [
  path.join(os.homedir(), ".local", "bin"),
  path.join(os.homedir(), ".bun", "bin"),
  path.join(os.homedir(), ".npm-global", "bin"),
  path.join(os.homedir(), ".claude", "local"),
  "/usr/local/bin",
  "/opt/homebrew/bin",
  "/usr/bin",
];

const cache = new Map<string, string | null>();

/**
 * Finds a CLI on the daemon host. Desktop-managed daemons often start with a minimal PATH, so
 * common user install locations are searched too.
 */
export function findBinary(name: string): string | null {
  if (cache.has(name)) return cache.get(name) ?? null;
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), ...EXTRA_DIRS].filter(Boolean);
  let found: string | null = null;
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) {
        found = candidate;
        break;
      }
    } catch {
      // Not here.
    }
  }
  cache.set(name, found);
  return found;
}
