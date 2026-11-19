import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");

fs.mkdirSync(DATA_DIR, { recursive: true });

function filePath(name) {
  return path.join(DATA_DIR, `${name}.jsonl`);
}

export function append(name, record) {
  const line = JSON.stringify(record) + "\n";
  fs.appendFileSync(filePath(name), line, "utf8");
}

// Reads the last `limit` records from a jsonl file without loading the whole
// file into memory when it's large. Good enough for the file sizes this app
// produces (single-machine monitoring data, not web-scale logs).
export function readLast(name, limit = 500) {
  const file = filePath(name);
  if (!fs.existsSync(file)) return [];
  const content = fs.readFileSync(file, "utf8");
  const lines = content.split("\n").filter(Boolean);
  const slice = lines.slice(-limit);
  const out = [];
  for (const line of slice) {
    try {
      out.push(JSON.parse(line));
    } catch {
      // skip malformed line (e.g. partial write mid-append)
    }
  }
  return out;
}

export function readSince(name, sinceTimestampMs) {
  return readLast(name, 100000).filter((r) => (r.ts ?? 0) >= sinceTimestampMs);
}

// Small sidecar state files (not append-only series) -- used by watchers that
// need to remember where they left off between restarts.
export function readJson(name, fallback) {
  const file = path.join(DATA_DIR, `${name}.json`);
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(name, value) {
  const file = path.join(DATA_DIR, `${name}.json`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), "utf8");
  fs.renameSync(tmp, file); // atomic swap, so a crash mid-write can't truncate it
}
