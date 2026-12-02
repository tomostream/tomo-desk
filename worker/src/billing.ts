import { PLANS, USDC_MINT, SOL_MINT, type PlanId } from "../../shared/src/index";
import type { Env } from "./env";
import { HttpError } from "./env";
import { gecko } from "./gecko";
import { b58encode, isMint, randomBytes } from "./util";

export type Currency = "USDC" | "SOL";
const SOL_QUOTE_MS = 10 * 60_000;
const USDC_QUOTE_MS = 30 * 60_000;
const SOL_TOLERANCE = 0.99; // accept 1% under the quoted amount

export interface InvoiceRow {
  id: string;
  user_id: string;
  plan: PlanId;
  currency: Currency;
  amount_usd: number;
  amount_atomic: string;
  reference: string;
  treasury: string;
  status: "pending" | "paid" | "expired";
  created_at: number;
  expires_at: number;
  signature: string | null;
  paid_at: number | null;
}

export async function solUsd(env: Env): Promise<number> {
  const j = await gecko<any>(env, `/networks/solana/tokens/${SOL_MINT}`, 60);
  const p = Number(j?.data?.attributes?.price_usd);
  if (!Number.isFinite(p) || p <= 0) throw new HttpError(503, "price_unavailable");
  return p;
}

export function solanaPayUrl(inv: Pick<InvoiceRow, "treasury" | "currency" | "amount_atomic" | "reference" | "plan">): string {
  const amt = inv.currency === "USDC" ? Number(inv.amount_atomic) / 1e6 : Number(inv.amount_atomic) / 1e9;
  const q = new URLSearchParams();
  q.set("amount", String(inv.currency === "USDC" ? amt : Number(amt.toFixed(9))));
  if (inv.currency === "USDC") q.set("spl-token", USDC_MINT);
  q.set("reference", inv.reference);
  q.set("label", "Tomo Desk");
  q.set("message", `Tomo Desk Pro, ${PLANS[inv.plan].label}`);
  return `solana:${inv.treasury}?${q.toString()}`;
}

export async function createInvoice(env: Env, userId: string, plan: PlanId, currency: Currency) {
  const treasury = env.TREASURY_ADDRESS?.trim();
  if (!treasury || !isMint(treasury)) throw new HttpError(503, "billing_not_configured", "Payments are not switched on yet.");
  const p = PLANS[plan];
  if (!p) throw new HttpError(400, "bad_plan");
  let atomic: bigint;
  if (currency === "USDC") atomic = BigInt(Math.round(p.usd * 1_000_000));
  else if (currency === "SOL") atomic = BigInt(Math.ceil((p.usd / (await solUsd(env))) * 1e9));
  else throw new HttpError(400, "bad_currency");
  const id = "inv_" + b58encode(randomBytes(9));
  const reference = b58encode(randomBytes(32));
  const t = Date.now();
  const expires = t + (currency === "SOL" ? SOL_QUOTE_MS : USDC_QUOTE_MS);
  await env.DB.prepare("INSERT INTO invoices (id, user_id, plan, currency, amount_usd, amount_atomic, reference, treasury, status, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?, 'pending', ?, ?)")
    .bind(id, userId, plan, currency, p.usd, atomic.toString(), reference, treasury, t, expires)
    .run();
  const row = (await env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(id).first<InvoiceRow>())!;
  return publicInvoice(row);
}

export function publicInvoice(r: InvoiceRow) {
  return {
    id: r.id,
    plan: r.plan,
    currency: r.currency,
    amountUsd: r.amount_usd,
    amount: r.currency === "USDC" ? Number(r.amount_atomic) / 1e6 : Number(r.amount_atomic) / 1e9,
    amountAtomic: r.amount_atomic,
    treasury: r.treasury,
    reference: r.reference,
    mint: r.currency === "USDC" ? USDC_MINT : null,
    status: r.status,
    expiresAt: r.expires_at,
    signature: r.signature,
    solanaPay: solanaPayUrl(r),
  };
}

async function rpc<T = any>(env: Env, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new HttpError(502, "rpc_error", `rpc ${res.status}`);
  const j = (await res.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new HttpError(502, "rpc_error", j.error.message);
  return j.result as T;
}

/**
 * Check one parsed transaction against an invoice. Pure so it can be tested without a network.
 * Requires: finalized and successful, the reference key among the accounts, and the treasury
 * receiving at least the invoiced amount in the right currency.
 */
export function checkTransfer(tx: any, inv: Pick<InvoiceRow, "currency" | "amount_atomic" | "reference" | "treasury" | "created_at">): { ok: boolean; reason?: string } {
  if (!tx || tx.meta?.err) return { ok: false, reason: "failed_or_missing" };
  const keys: string[] = (tx.transaction?.message?.accountKeys ?? []).map((k: any) => (typeof k === "string" ? k : k.pubkey));
  if (!keys.includes(inv.reference)) return { ok: false, reason: "no_reference" };
  if (tx.blockTime && tx.blockTime * 1000 < inv.created_at - 60_000) return { ok: false, reason: "too_old" };
  const need = BigInt(inv.amount_atomic);
  if (inv.currency === "SOL") {
    const i = keys.indexOf(inv.treasury);
    if (i < 0) return { ok: false, reason: "treasury_not_in_tx" };
    const delta = BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]);
    const min = (need * BigInt(Math.round(SOL_TOLERANCE * 1000))) / 1000n;
    return delta >= min ? { ok: true } : { ok: false, reason: "amount_too_low" };
  }
  const sum = (list: any[] | undefined) =>
    (list ?? []).filter((b) => b.mint === USDC_MINT && b.owner === inv.treasury).reduce((s, b) => s + BigInt(b.uiTokenAmount?.amount ?? "0"), 0n);
  const delta = sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances);
  return delta >= need ? { ok: true } : { ok: false, reason: "amount_too_low" };
}

async function applyPayment(env: Env, inv: InvoiceRow, signature: string): Promise<boolean> {
  const t = Date.now();
  const days = PLANS[inv.plan].days;
  // The UNIQUE signature column makes a transaction count for one invoice only.
  const mark = await env.DB.prepare("UPDATE invoices SET status = 'paid', signature = ?, paid_at = ? WHERE id = ? AND status = 'pending'").bind(signature, t, inv.id).run().catch(() => null);
  if (!mark || !mark.meta.changes) return false;
  await env.DB.prepare("UPDATE users SET pro_until = MAX(pro_until, ?1) + ?2 WHERE id = ?3").bind(t, days * 86_400_000, inv.user_id).run();
  return true;
}

/** Look for a payment by reference and unlock Pro when it is found and verified. */
export async function refreshInvoice(env: Env, id: string, userId: string) {
  let inv = await env.DB.prepare("SELECT * FROM invoices WHERE id = ? AND user_id = ?").bind(id, userId).first<InvoiceRow>();
  if (!inv) throw new HttpError(404, "invoice_not_found");
  if (inv.status === "pending") {
    const sigs = await rpc<{ signature: string; err: unknown }[]>(env, "getSignaturesForAddress", [inv.reference, { limit: 5, commitment: "finalized" }]).catch(() => []);
    for (const s of sigs) {
      if (s.err) continue;
      const tx = await rpc(env, "getTransaction", [s.signature, { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 }]).catch(() => null);
      const r = checkTransfer(tx, inv);
      if (r.ok && (await applyPayment(env, inv, s.signature))) break;
    }
    inv = (await env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(id).first<InvoiceRow>())!;
    if (inv.status === "pending" && inv.expires_at < Date.now()) {
      await env.DB.prepare("UPDATE invoices SET status = 'expired' WHERE id = ? AND status = 'pending'").bind(id).run();
      inv.status = "expired";
    }
  }
  const u = await env.DB.prepare("SELECT pro_until FROM users WHERE id = ?").bind(userId).first<{ pro_until: number }>();
  return { invoice: publicInvoice(inv), proUntil: u?.pro_until ?? 0 };
}
