import type { Env } from "./env";

export async function cacheGet<T = unknown>(env: Env, key: string, allowStale = false): Promise<T | null> {
  const row = await env.DB.prepare("SELECT value, expires_at FROM cache WHERE key = ?").bind(key).first<{ value: string; expires_at: number }>();
  if (!row) return null;
  if (!allowStale && row.expires_at < Date.now()) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function cacheSet(env: Env, key: string, value: unknown, ttlSec: number): Promise<void> {
  await env.DB.prepare("INSERT INTO cache (key, value, expires_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?2, expires_at = ?3")
    .bind(key, JSON.stringify(value), Date.now() + ttlSec * 1000)
    .run();
}

export async function cacheSweep(env: Env): Promise<void> {
  // Keep stale rows for an hour so a rate-limited upstream can still be answered from cache.
  await env.DB.prepare("DELETE FROM cache WHERE expires_at < ?").bind(Date.now() - 3600_000).run();
}
