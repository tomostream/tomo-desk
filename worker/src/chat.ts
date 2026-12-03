import { LIMITS, type Signal, type TokenInfo, type Tier } from "../../shared/src/index";
import type { Env } from "./env";
import { HttpError } from "./env";
import { cacheGet } from "./cache";
import { factsForTopic, guardCopy, loadPack, matchKnowledge, type KnowledgeLink } from "./knowledge";
import { querySignals } from "./signals";
import { searchToken } from "./tokens";
import { dayKey, isMint } from "./util";

const STOP = new Set(["how","is","what","whats","the","a","an","of","on","about","price","doing","today","now","tell","me","do","does","you","it","this","that","token","coin","and","or","to","for","in","at","up","down","why","moving","going","with","think","are","can","show","give","any","any","good","buy","sell","right","tomo","hey","hi","please","market","solana"]);

export function extractCandidates(text: string): string[] {
  const mint = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
  if (mint && isMint(mint[0])) return [mint[0]];
  const out: string[] = [];
  for (const m of text.matchAll(/\$([A-Za-z0-9]{2,12})/g)) out.push(m[1]);
  for (const w of text.replace(/[?!.,]/g, " ").split(/\s+/)) {
    if (/^[A-Za-z0-9]{2,12}$/.test(w) && !STOP.has(w.toLowerCase())) out.push(w);
  }
  return Array.from(new Set(out)).slice(0, 3);
}

export const fmtUsd = (v: number): string => {
  if (!Number.isFinite(v)) return "n/a";
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.0001) return `$${v.toFixed(5)}`;
  return `$${v.toPrecision(3)}`;
};
const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

export function factsForToken(t: TokenInfo): string {
  return [
    `Token: ${t.name} (${t.symbol})`,
    `Price: ${fmtUsd(t.priceUsd)}`,
    `Change 1h: ${pct(t.change1hPct)}`,
    `Change 24h: ${pct(t.change24hPct)}`,
    `Volume 24h: ${fmtUsd(t.volume24hUsd)}`,
    `Liquidity: ${fmtUsd(t.liquidityUsd)}`,
    `Market cap: ${t.marketCapUsd != null ? fmtUsd(t.marketCapUsd) : "unknown"}`,
    t.flags.length ? `Risk flags: ${t.flags.join(", ")}` : "Risk flags: none seen",
    "Source: CoinGecko onchain data",
  ].join("\n");
}

export function templateAnswer(t: TokenInfo | null, signals: Signal[], mood: string): string {
  if (t) {
    const flag = t.flags.length ? ` Heads up: ${t.flags.map((f) => f.replace(/_/g, " ")).join(", ")}.` : "";
    return `${t.symbol} is at ${fmtUsd(t.priceUsd)}, ${pct(t.change1hPct)} in the last hour and ${pct(t.change24hPct)} on the day. Liquidity is ${fmtUsd(t.liquidityUsd)}.${flag}`;
  }
  if (signals.length) {
    const s = signals[0];
    return `The market feels ${mood} right now. ${s.symbol} is the one moving most, ${pct(s.change1hPct)} in the last hour with ${s.volumeMultiple}x its usual volume.`;
  }
  return `The market feels ${mood} right now and nothing small is standing out. Ask me about a token by name.`;
}

export function cleanAnswer(s: string): string {
  return s.replace(/[\u2014\u2013]/g, ", ").replace(/\s+/g, " ").trim().slice(0, 320);
}

/** Count one question against the caller's daily allowance. Throws 429 when used up. */
export async function useChat(env: Env, key: string, tier: Tier): Promise<number> {
  const limit = LIMITS[tier].chatPerDay;
  const row = await env.DB.prepare("INSERT INTO usage (key, day, count) VALUES (?1, ?2, 1) ON CONFLICT(key, day) DO UPDATE SET count = count + 1 RETURNING count").bind("chat:" + key, dayKey()).first<{ count: number }>();
  const used = row?.count ?? 1;
  if (used > limit) throw new HttpError(429, "chat_limit", tier === "free" ? "That is all my free answers for today. Pro gives you 100 a day." : "That is all for today. I will be back tomorrow.");
  return limit - used;
}

const TOMO_VOICE = "You are Tomo, a small friendly chibi companion on the user's desktop, soft-spoken and a little nerdy. Answer the question using ONLY the FACTS, in the first person. Reply in at most three short plain sentences. Never predict prices, never invent numbers, do not use dashes or emoji. Never mention OpenPets, mopen, Jakarta, Indonesia, or time zones. If the facts include Not financial advice, repeat that. If the facts do not answer the question, say so briefly.";

export async function answer(env: Env, tier: Tier, text: string, mintHint?: string): Promise<{ answer: string; token: TokenInfo | null; links: KnowledgeLink[] }> {
  const pack = await loadPack(env);
  const topic = mintHint ? null : matchKnowledge(text, pack);
  if (topic) {
    let reply = "";
    if (env.AI) {
      try {
        const out: any = await env.AI.run("@cf/meta/llama-3.1-8b-instruct" as any, {
          messages: [
            { role: "system", content: TOMO_VOICE },
            { role: "user", content: `FACTS:\n${factsForTopic(topic)}\n\nQUESTION: ${text.slice(0, 300)}` },
          ],
          max_tokens: 140,
        });
        reply = cleanAnswer(String(out?.response ?? ""));
      } catch {
        reply = "";
      }
    }
    if (!reply) reply = cleanAnswer(topic.answer);
    return { answer: reply, token: null, links: topic.links };
  }

  let token: TokenInfo | null = null;
  const cands = mintHint && isMint(mintHint) ? [mintHint] : extractCandidates(text);
  for (const c of cands) {
    token = await searchToken(env, c).catch(() => null);
    if (token) break;
  }
  const moodRow = await cacheGet<{ mood: string }>(env, "mood", true);
  const mood = moodRow?.mood === "up" ? "green" : moodRow?.mood === "down" ? "red" : "calm";
  const signals = token ? [] : await querySignals(env, { tier, limit: 3 });
  const facts = token ? factsForToken(token) : `Market mood: ${mood}\n` + signals.map((s) => `Mover: ${s.symbol} ${pct(s.change1hPct)} 1h, ${s.volumeMultiple}x volume, liquidity ${fmtUsd(s.liquidityUsd)}`).join("\n");
  let reply = "";
  if (env.AI) {
    try {
      const out: any = await env.AI.run("@cf/meta/llama-3.1-8b-instruct" as any, {
        messages: [
          { role: "system", content: TOMO_VOICE },
          { role: "user", content: `FACTS:\n${facts}\n\nQUESTION: ${text.slice(0, 300)}` },
        ],
        max_tokens: 110,
      });
      reply = cleanAnswer(String(out?.response ?? ""));
    } catch {
      reply = "";
    }
  }
  if (!reply) reply = templateAnswer(token, signals, mood);
  return { answer: cleanAnswer(reply), token, links: [] };
}
