import type { Settings } from "../../shared/src/index";
import { api, loadTokens, signedIn } from "./api";
import { getAccount, loadSettings, saveSettings, setAccount, setEntitlement } from "./store";

/** Refresh who we are and which plan applies. Safe to call often. */
export async function refreshAccount(): Promise<void> {
  await loadTokens();
  if (!signedIn()) setAccount(null);
  try {
    const me = await api.me();
    setEntitlement({ tier: me.tier, paymentsEnabled: !!me.paymentsEnabled });
    if (!signedIn()) return;
    if (me.signedIn && me.wallet) setAccount({ wallet: me.wallet, tier: me.tier, proUntil: me.proUntil });
    else setAccount(null);
  } catch {
    /* offline: keep what we know */
  }
}

/** Settings are local first. Pull a newer copy from the account, or push ours if it is newer. Newest change wins. */
export async function syncSettings(): Promise<"pulled" | "pushed" | "same" | "skipped"> {
  if (!signedIn() || !getAccount()) return "skipped";
  try {
    const remote = await api.getSettings();
    const local = loadSettings();
    if (remote.updatedAt > local.updatedAt) {
      saveSettings({ ...remote.settings, updatedAt: remote.updatedAt }, { stamp: false });
      return "pulled";
    }
    if (local.updatedAt > remote.updatedAt) {
      await pushSettings(local);
      return "pushed";
    }
    return "same";
  } catch {
    return "skipped";
  }
}

export async function pushSettings(s: Settings = loadSettings()): Promise<void> {
  if (!signedIn() || !getAccount()) return;
  const r = await api.putSettings(s);
  // The server clamps to the plan. Keep its answer and its timestamp so both sides agree.
  saveSettings({ ...r.settings, updatedAt: r.updatedAt }, { stamp: false });
}

let timer: number | undefined;
export function pushSoon(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => void pushSettings().catch(() => undefined), 1500);
}
