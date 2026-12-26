import { createHash } from "crypto";
import fs, { type FileHandle } from "fs/promises";
import path from "path";
import type { DuplicateFile, DuplicateProgress } from "../../../types/libraryHealth";
import { getCacheList } from "../cacheService";
import { getConfig } from "../configService";
import { fileRevision } from "../tagWrites";

import { isSameOrInside, isSamePath, outermostFolders } from "./libraryPaths";

type Candidate = DuplicateFile & { realPath: string; revision: string };
const chunkSize = 256 * 1024;
const append = <K, T>(map: Map<K, T[]>, key: K, value: T) => {
  const group = map.get(key);
  if (group) group.push(value);
  else map.set(key, [value]);
};

async function openCandidate(file: Candidate) {
  if (!isSamePath(await fs.realpath(file.path), file.realPath)) throw new Error("File moved");
  const handle = await fs.open(file.realPath, "r");
  try {
    if (fileRevision(await handle.stat({ bigint: true })) !== file.revision)
      throw new Error("File changed");
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function checkRevision(file: Candidate, handle: FileHandle) {
  if (
    fileRevision(await handle.stat({ bigint: true })) !== file.revision ||
    fileRevision(await fs.lstat(file.path, { bigint: true })) !== file.revision
  )
    throw new Error("File changed");
}

async function digest(file: Candidate, signal: AbortSignal) {
  const handle = await openCandidate(file);
  try {
    const hash = createHash("sha256");
    const stream = handle.createReadStream({ autoClose: false, highWaterMark: chunkSize, signal });
    for await (const chunk of stream) hash.update(chunk);
    await checkRevision(file, handle);
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

async function equalFiles(left: Candidate, right: Candidate, signal: AbortSignal) {
  const first = await openCandidate(left);
  try {
    const second = await openCandidate(right);
    try {
      const a = Buffer.allocUnsafe(chunkSize);
      const b = Buffer.allocUnsafe(chunkSize);
      for (let offset = 0; offset < left.size; offset += chunkSize) {
        signal.throwIfAborted();
        const length = Math.min(chunkSize, left.size - offset);
        const [partA, partB] = await Promise.all([
          first.read(a, 0, length, offset),
          second.read(b, 0, length, offset),
        ]);
        if (partA.bytesRead !== length || partB.bytesRead !== length) throw new Error("Short read");
        if (!a.subarray(0, length).equals(b.subarray(0, length))) return false;
      }
      await checkRevision(left, first);
      await checkRevision(right, second);
      return true;
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
}

export async function scanDuplicateFiles(
  signal: AbortSignal,
  onProgress: (progress: DuplicateProgress) => void,
) {
  const roots = await Promise.all(
    outermostFolders(getConfig().libraryPaths).map(async (root) => ({
      root,
      realRoot: await fs.realpath(root).catch(() => undefined),
    })),
  );
  const library = getCacheList().filter(({ isMedia, isDirectory }) => isMedia && !isDirectory);
  const skipped = new Set<string>();
  const bySize = new Map<number, Candidate[]>();
  let lastReport = 0;
  const report = (phase: DuplicateProgress["phase"], processed: number, total: number) => {
    const now = Date.now();
    if (processed === 0 || processed === total || now - lastReport >= 100) {
      lastReport = now;
      onProgress({ phase, processed, total });
    }
  };
  report("checking", 0, library.length);
  for (const [index, track] of library.entries()) {
    signal.throwIfAborted();
    try {
      const location = roots.find(({ root }) => isSameOrInside(track.path, root));
      if (!location?.realRoot) throw new Error("Library folder is unavailable");
      const realPath = await fs.realpath(track.path);
      if (
        !isSamePath(
          realPath,
          path.join(location.realRoot, path.relative(location.root, track.path)),
        )
      )
        throw new Error("File resolves outside its library location");
      const stat = await fs.lstat(track.path, { bigint: true });
      if (!stat.isFile() || stat.size === 0n) throw new Error("Empty or unavailable file");
      append(bySize, Number(stat.size), {
        path: track.path,
        realPath,
        size: Number(stat.size),
        mtime: Number(stat.mtimeNs) / 1e6,
        revision: fileRevision(stat),
      });
    } catch {
      skipped.add(track.path);
    }
    report("checking", index + 1, library.length);
  }
  const byDigest = new Map<string, Candidate[]>();
  const candidates = [...bySize.values()].filter((group) => group.length > 1).flat();
  report("hashing", 0, candidates.length);
  for (const [index, file] of candidates.entries()) {
    signal.throwIfAborted();
    try {
      append(byDigest, `${file.size}:${await digest(file, signal)}`, file);
    } catch {
      signal.throwIfAborted();
      skipped.add(file.path);
    }
    report("hashing", index + 1, candidates.length);
  }
  const matches = [...byDigest.values()].filter((group) => group.length > 1);
  const groups: Candidate[][] = [];
  report("verifying", 0, matches.length);
  for (const [index, candidates] of matches.entries()) {
    signal.throwIfAborted();
    // Drop a changed reference and retry the remaining candidates against a new reference.
    let remaining = candidates;
    while (remaining.length > 1) {
      signal.throwIfAborted();
      const [reference, ...others] = remaining;
      const equal = [reference];
      const different: Candidate[] = [];
      for (const candidate of others) {
        try {
          ((await equalFiles(reference, candidate, signal)) ? equal : different).push(candidate);
        } catch {
          signal.throwIfAborted();
          const current = await fs.lstat(reference.path, { bigint: true }).catch(() => undefined);
          if (!current || fileRevision(current) !== reference.revision) {
            skipped.add(reference.path);
            break;
          }
          skipped.add(candidate.path);
        }
      }
      if (skipped.has(reference.path)) {
        remaining = others.filter(({ path }) => !skipped.has(path));
        continue;
      }
      if (equal.length > 1) groups.push(equal);
      remaining = different;
    }
    report("verifying", index + 1, matches.length);
  }
  const verified: DuplicateFile[][] = [];
  for (const group of groups) {
    const current: DuplicateFile[] = [];
    for (const file of group) {
      signal.throwIfAborted();
      const stat = await fs.lstat(file.path, { bigint: true }).catch(() => undefined);
      if (stat && fileRevision(stat) === file.revision) {
        const { path, mtime, size } = file;
        current.push({ path, mtime, size });
      } else {
        skipped.add(file.path);
      }
    }
    if (current.length > 1) verified.push(current);
  }
  signal.throwIfAborted();
  return { groups: verified, skipped: skipped.size };
}
