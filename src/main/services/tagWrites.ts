import type { BigIntStats } from "fs";
const writes = new Map<string, Promise<unknown>>();

export async function serializeTagWrite<T>(filePath: string, write: () => T | Promise<T>) {
  const pending = (writes.get(filePath) ?? Promise.resolve()).then(write, write);
  writes.set(filePath, pending);
  try {
    return await pending;
  } finally {
    if (writes.get(filePath) === pending) writes.delete(filePath);
  }
}

export const fileRevision = (stats: BigIntStats) =>
  [stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join(":");

export class UnsupportedTag extends Error {}
