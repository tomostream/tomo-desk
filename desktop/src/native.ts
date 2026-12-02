import { invoke } from "@tauri-apps/api/core";

export const inTauri = (): boolean => typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== "undefined";

/** OS keychain (Windows Credential Manager, macOS Keychain). Falls back to nothing in a plain browser. */
export async function secretGet(key: string): Promise<string | null> {
  if (!inTauri()) return null;
  try {
    return (await invoke<string | null>("secret_get", { key })) ?? null;
  } catch {
    return null;
  }
}
export async function secretSet(key: string, value: string): Promise<void> {
  if (inTauri()) await invoke("secret_set", { key, value });
}
export async function secretDelete(key: string): Promise<void> {
  if (inTauri()) await invoke("secret_delete", { key }).catch(() => undefined);
}
