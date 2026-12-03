import { DEFAULT_SETTINGS, LIMITS, sanitizeSettings, type Settings, type Tier } from "../../shared/src/index";

const KEY = "tomo.settings.v1";
const INSTALL = "tomo.install";
const ACCOUNT = "tomo.account.v1";

export interface Account {
  wallet: string;
  tier: Tier;
  proUntil: number;
}

export function installId(): string {
  let id = localStorage.getItem(INSTALL);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(INSTALL, id);
  }
  return id;
}

export function getAccount(): Account | null {
  try {
    const raw = localStorage.getItem(ACCOUNT);
    return raw ? (JSON.parse(raw) as Account) : null;
  } catch {
    return null;
  }
}
export function setAccount(a: Account | null): void {
  if (a) localStorage.setItem(ACCOUNT, JSON.stringify(a));
  else localStorage.removeItem(ACCOUNT);
}
const ENT = "tomo.entitlement.v1";
export interface Entitlement { tier: Tier; paymentsEnabled: boolean }
export function getEntitlement(): Entitlement | null {
  try { const raw = localStorage.getItem(ENT); return raw ? (JSON.parse(raw) as Entitlement) : null; } catch { return null; }
}
export function setEntitlement(e: Entitlement): void { localStorage.setItem(ENT, JSON.stringify(e)); }
/** The server decides the tier. While payments are off it says "pro" for everyone. */
export const currentTier = (): Tier => {
  const e = getEntitlement();
  if (e?.tier === "pro" || e?.tier === "free") return e.tier;
  // Early access: payments are off, so until the server says otherwise everyone has every feature.
  if (!getAccount()) return "pro";
  const a = getAccount();
  return a && a.proUntil > Date.now() ? "pro" : "free";
};
export const paymentsEnabled = (): boolean => getEntitlement()?.paymentsEnabled ?? false;

/** Settings live on this computer first. A linked account syncs them, and the plan limits always apply. */
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return sanitizeSettings(raw ? JSON.parse(raw) : DEFAULT_SETTINGS, currentTier());
  } catch {
    return sanitizeSettings(DEFAULT_SETTINGS, currentTier());
  }
}

export function saveSettings(patch: Partial<Settings>, opts: { stamp?: boolean } = { stamp: true }): Settings {
  const next = sanitizeSettings({ ...loadSettings(), ...patch, updatedAt: opts.stamp === false ? (patch.updatedAt ?? loadSettings().updatedAt) : Date.now() }, currentTier());
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export const limits = () => LIMITS[currentTier()];

// ---- Small persisted runtime state ---------------------------------------
export interface RuntimeState {
  muted: boolean;
  shownAt: number[];
  lastByMint: Record<string, number>;
  seen: string[];
  lastAmbient: number;
  lastMood: string;
  lastMoodAnim: number;
  /** News ids already shown, and when the last headline that was not about your tokens appeared. */
  newsSeen: string[];
  lastNewsAt: number;
  /** Horizontal spot on the desk, 0-1 across the current display, plus that display's id. */
  deskXRatio: number;
  deskMonitor: string | null;
}
const RT = "tomo.runtime.v1";
export function loadRuntime(): RuntimeState {
  try {
    const r = JSON.parse(localStorage.getItem(RT) ?? "{}") as Partial<RuntimeState>;
    const ratio = typeof r.deskXRatio === "number" && Number.isFinite(r.deskXRatio) ? Math.min(1, Math.max(0, r.deskXRatio)) : 0.78;
    return { muted: !!r.muted, shownAt: r.shownAt ?? [], lastByMint: r.lastByMint ?? {}, seen: r.seen ?? [], lastAmbient: r.lastAmbient ?? 0, lastMood: r.lastMood ?? "flat", lastMoodAnim: r.lastMoodAnim ?? 0, newsSeen: r.newsSeen ?? [], lastNewsAt: r.lastNewsAt ?? 0, deskXRatio: ratio, deskMonitor: typeof r.deskMonitor === "string" ? r.deskMonitor : null };
  } catch {
    return { muted: false, shownAt: [], lastByMint: {}, seen: [], lastAmbient: 0, lastMood: "flat", lastMoodAnim: 0, newsSeen: [], lastNewsAt: 0, deskXRatio: 0.78, deskMonitor: null };
  }
}
export function saveRuntime(r: RuntimeState): void {
  r.seen = r.seen.slice(-200);
  r.newsSeen = r.newsSeen.slice(-200);
  r.shownAt = r.shownAt.filter((t) => Date.now() - t < 3600_000);
  localStorage.setItem(RT, JSON.stringify(r));
}
