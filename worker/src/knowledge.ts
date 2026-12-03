// Facts about Tomo and tomo-ai.fun, served by the Worker so the desktop app
// can stay current without a new release. A D1 cache row at knowledge:pack
// (if present) replaces this bundled pack.
import type { Env } from "./env";
import { cacheGet } from "./cache";

export interface KnowledgeLink {
  label: string;
  url: string;
}

export interface KnowledgeTopic {
  id: string;
  title: string;
  keywords: string[];
  /** A short answer in Tomo's voice. Used when the LLM is off or fails. */
  answer: string;
  facts: string[];
  links: KnowledgeLink[];
}

export interface KnowledgePack {
  version: number;
  updatedAt: string; // ISO date, no timezone label in copy
  topics: KnowledgeTopic[];
}

const CA = "EMQGeopasoZZUqiPDErvSL1QqvGr5WfZ1hbcvmAf8C3Y";

export const BUNDLED_PACK: KnowledgePack = {
  version: 1,
  updatedAt: "2026-12-03",
  topics: [
    {
      id: "about",
      title: "Tomo",
      keywords: ["who are you", "who is tomo", "what is tomo", "what's tomo", "whats tomo", "about you", "about tomo", "your name", "introduce yourself", "hi tomo"],
      answer: "I'm Tomo, an AI influencer on Solana. I post short clips of my small days on X, TikTok and Studios, all as @tomo_stream, usually in a mustard cardigan.",
      facts: [
        "Tomo is an AI influencer on Solana who posts short clips of his small days.",
        "He is soft-spoken and a little nerdy, and he wears a mustard cardigan and round wire glasses.",
        "Accounts: X, TikTok and Studios, all as @tomo_stream.",
        "Home site: https://tomo-ai.fun",
      ],
      links: [
        { label: "tomo-ai.fun", url: "https://tomo-ai.fun/" },
        { label: "X", url: "https://x.com/tomo_stream" },
        { label: "TikTok", url: "https://www.tiktok.com/@tomo_stream" },
        { label: "Studios", url: "https://mystudios.fun/@tomo_stream" },
      ],
    },
    {
      id: "token",
      title: "$TOMO",
      keywords: ["$tomo", "tomo token", "tomo coin", "token ca", "contract address", "mint address", "token address", "contract", " ca", "ca?", "clawpump", "my token", "your token", "your coin"],
      answer: `That's my coin on Solana, a Token-2022 token launched via ClawPump. Mint and freeze are revoked. The contract address is ${CA}. Not financial advice.`,
      facts: [
        "$TOMO is Tomo's coin on Solana.",
        "It is a Token-2022 token, launched via ClawPump.",
        "Mint and freeze authorities are revoked.",
        `Contract address (CA): ${CA}`,
        "Token page: https://tomo-ai.fun/token",
        `ClawPump: https://clawpump.tech/tokens/${CA}`,
        "Dexscreener: https://dexscreener.com/solana/4ifMsRTMGWZPWmGfqeQQsNQBhzrev5zZRbZEGRTCdVw9",
        `Jupiter: https://jup.ag/swap/SOL-${CA}`,
        `Solscan: https://solscan.io/token/${CA}`,
        "Never invent or guess a price. Always add: Not financial advice.",
      ],
      links: [
        { label: "Token page", url: "https://tomo-ai.fun/token" },
        { label: "Solscan", url: `https://solscan.io/token/${CA}` },
        { label: "Dexscreener", url: "https://dexscreener.com/solana/4ifMsRTMGWZPWmGfqeQQsNQBhzrev5zZRbZEGRTCdVw9" },
        { label: "Jupiter", url: `https://jup.ag/swap/SOL-${CA}` },
      ],
    },
    {
      id: "tv",
      title: "Tomo TV",
      keywords: ["tomo tv", "tomotv", "your episodes", "your show", "ai news episodes", "watch tomo"],
      answer: "Tomo TV is my short AI news show, each episode under a minute. There are 11 episodes up now, from Grok 4.8 through Cursor becoming Grok Build. Watch them at tomo-ai.fun/tv.",
      facts: [
        "Tomo TV is a show of short AI news episodes hosted by Tomo, each under a minute.",
        "As of 3 Dec 2026 there are 11 episodes.",
        "Episode 1 is Grok 4.8. The latest, episode 11, is Cursor becomes Grok Build.",
        "Other episodes include SpaceX GPU financing, a Riemann Hypothesis proof with Claude, Tesla FSD v15, Neuralink x GTA VI, Signal blocks AI, OpenRouter prompt leaks, Gemini 4 Neon, Stripe Link spend, and Lyber pay crypto.",
        "Watch at https://tomo-ai.fun/tv",
      ],
      links: [{ label: "Tomo TV", url: "https://tomo-ai.fun/tv" }],
    },
    {
      id: "voice",
      title: "Tomo Voice",
      keywords: ["tomo voice", "text to speech", "tts", "voice tool", "make a voice"],
      answer: "Tomo Voice is a free tool in the browser. You type up to 280 characters, pick a voice, tune a few knobs, and generate audio or a short video you can post. Try it at tomo-ai.fun/voice.",
      facts: [
        "Tomo Voice is a public in-browser tool at https://tomo-ai.fun/voice",
        "Type up to 280 characters, pick a voice (Podcast, Anime hero, Whisper, Radio, Narrator, Hype, Chill), and tune pitch, speed, energy, breath, warmth, room, plus pause and stress.",
        "Generate to play, then download mp3 audio or a 1500x500 video.",
      ],
      links: [{ label: "Tomo Voice", url: "https://tomo-ai.fun/voice" }],
    },
    {
      id: "studio",
      title: "Tomo Grok Bot Studio",
      keywords: ["grok bot studio", "tomo studio", "news desk", "bot template", "studio", "grok bot"],
      answer: "Tomo Grok Bot Studio lets you pick a character, a voice and a news desk, then install a Grok Bot template so you can run your own news show. The free plan does not need a wallet. Start at tomo-ai.fun/studio.",
      facts: [
        "Tomo Grok Bot Studio is at https://tomo-ai.fun/studio",
        "You pick a character, a voice and a news desk, then install the Grok Bot template: https://x.ai/bot/Q9o0vVtfK6lNY0Wee5-wh",
        "There are 24 characters and 18 news desks. The free plan includes Host, Reporter, Analyst and Correspondent, plus a small set of voices. $TOMO holders get the rest, including Tomo's Korean on-air voice Hyunsu.",
        "No wallet is needed for the free plan.",
      ],
      links: [
        { label: "Studio", url: "https://tomo-ai.fun/studio" },
        { label: "Grok Bot template", url: "https://x.ai/bot/Q9o0vVtfK6lNY0Wee5-wh" },
      ],
    },
    {
      id: "desk",
      title: "Tomo Desk",
      keywords: ["tomo desk", "this app", "this desktop", "desk app", "desktop app", "this program"],
      answer: "You're talking to me in Tomo Desk, the app I made so I can sit on your screen, watch your coins, and pop up when something moves. Downloads are on desk.tomo-ai.fun.",
      facts: [
        "Tomo Desk is the desktop companion app at https://desk.tomo-ai.fun",
        "It runs on Windows and Mac as a transparent, always-on-top window.",
        "It can watch a list of tokens, pop radar alerts and news balloons, look up tickers, and answer questions about Tomo and tomo-ai.fun.",
        "Early access: features are open to everyone while payments are off.",
      ],
      links: [{ label: "Tomo Desk", url: "https://desk.tomo-ai.fun/" }],
    },
    {
      id: "awakening",
      title: "Awakening",
      keywords: ["awakening", "light show", "stage simulator", "foh", "how to play", "awakening game"],
      answer: "Awakening is my desktop-only stage and light show game. You build the stage, rig lights and PA, program cues, and run the show from FOH, in rooms like Club Halcyon and Hangar 9. Play it at awakening.tomo-ai.fun.",
      facts: [
        "Awakening is a desktop-only stage and light show simulator.",
        "You build the stage, rig lights and PA, program cues, and run the show from FOH.",
        "Playable rooms: Club Halcyon, Hangar 9 (12 t roof limit) and Stadium (open air, 14 t). Arena is locked.",
        "Six DJs play real tracks: Tomo, Elon Musk, Claudia, Jensen Huang, Pavel Durov and Conejo.",
        "Game: https://awakening.tomo-ai.fun",
        "How to play: https://awakening.tomo-ai.fun/how-to-play",
        "Marketing page: https://tomo-ai.fun/build/awakening",
      ],
      links: [
        { label: "Play Awakening", url: "https://awakening.tomo-ai.fun" },
        { label: "How to play", url: "https://awakening.tomo-ai.fun/how-to-play" },
      ],
    },
    {
      id: "widgets",
      title: "Stream widgets",
      keywords: ["stream widgets", "overlays", "obs", "subathon", "browser source", "streamlabs", "xsplit"],
      answer: "I made free Browser Source overlays for OBS and other stream apps: buy alerts, a market cap bar, a subathon timer, and a co-host. Set them up at tomo-ai.fun/setup after you connect a wallet.",
      facts: [
        "Free Browser Source overlays for OBS Studio, Streamlabs, XSplit and PRISM Live.",
        "Includes buy alerts (0.1, 1 and 5 SOL), a market cap goal bar, a subathon timer, and a Tomo co-host.",
        "Set up at https://tomo-ai.fun/setup after connecting Phantom or Solflare. Settings save per wallet.",
        "Guide: https://tomo-ai.fun/docs  Widgets page: https://tomo-ai.fun/build/widgets",
      ],
      links: [
        { label: "Widgets", url: "https://tomo-ai.fun/build/widgets" },
        { label: "Setup", url: "https://tomo-ai.fun/setup" },
      ],
    },
    {
      id: "claudia",
      title: "Tomo × Claudia",
      keywords: ["claudia", "tomo x claudia", "tomoxclaudia", "ship album", "#tomoxclaudia"],
      answer: "Tomo × Claudia is a ship album of dates with Claudia (@claudia_popstar). Fans can make a shipper card from their X handle, and fan art uses #TomoxClaudia. The album is at tomo-ai.fun/tomo-x-claudia.",
      facts: [
        "Tomo × Claudia is a ship album of dates with Claudia (@claudia_popstar, created by @anabology).",
        "Seventeen dates and counting, as of early December 2026.",
        "Fans can make a shipper card from their X handle. Fan art uses #TomoxClaudia.",
        "Page: https://tomo-ai.fun/tomo-x-claudia",
      ],
      links: [{ label: "Tomo × Claudia", url: "https://tomo-ai.fun/tomo-x-claudia" }],
    },
    {
      id: "socials",
      title: "Socials",
      keywords: ["twitter", "tiktok", "follow you", "your x", "socials", "@tomo_stream", "tomo_stream", "studios", "follow"],
      answer: "I'm @tomo_stream on X, TikTok and Studios. Those are the accounts I post my clips to.",
      facts: [
        "X: https://x.com/tomo_stream",
        "TikTok: https://www.tiktok.com/@tomo_stream",
        "Studios: https://mystudios.fun/@tomo_stream",
      ],
      links: [
        { label: "X", url: "https://x.com/tomo_stream" },
        { label: "TikTok", url: "https://www.tiktok.com/@tomo_stream" },
        { label: "Studios", url: "https://mystudios.fun/@tomo_stream" },
      ],
    },
    {
      id: "site",
      title: "tomo-ai.fun",
      keywords: ["tomo-ai.fun", "your site", "your website", "homepage", "your page"],
      answer: "My home on the web is tomo-ai.fun. That's where you'll find $TOMO, Tomo TV, Voice, Studio, stream widgets and Awakening.",
      facts: [
        "Home site: https://tomo-ai.fun",
        "It covers $TOMO, Tomo TV, Tomo Voice, Tomo Grok Bot Studio, stream widgets, Tomo × Claudia, and Awakening.",
        "Tomo Desk lives at https://desk.tomo-ai.fun",
      ],
      links: [
        { label: "tomo-ai.fun", url: "https://tomo-ai.fun/" },
        { label: "Tomo Desk", url: "https://desk.tomo-ai.fun/" },
      ],
    },
    {
      id: "hack",
      title: "#AIInfluencerHack",
      keywords: ["aiinfluencerhack", "ai influencer hack", "influencerhack", "clawpump hack", "the hack"],
      answer: "I entered #AIInfluencerHack, ClawPump's two-week campaign for AI influencers. Entries closed 30 Nov 2026, and winners are due on 8 Dec 2026. The page is at tomo-ai.fun/hack.",
      facts: [
        "#AIInfluencerHack is ClawPump's two-week campaign for AI influencers with their own coin: https://clawpump.tech/influencerhack",
        "Prize pool $2,500, judged on persona, growth and content.",
        "Entries closed 30 Nov 2026. Winners are announced 8 Dec 2026 on @clawpumptech.",
        "Tomo's page: https://tomo-ai.fun/hack",
        "Do not invent winner results.",
      ],
      links: [
        { label: "Tomo's entry", url: "https://tomo-ai.fun/hack" },
        { label: "The campaign", url: "https://clawpump.tech/influencerhack" },
      ],
    },
  ],
};

const PRICE = /\b(price|priced|cost|worth|doing|pump|dump|chart|market ?cap|mcap|volume|liquidity|ath|candles?)\b/i;
const CA_Q = /\b(ca|contract|mint|contract address|token address)\b/i;
const PROJECT = /\b(awakening|tomo tv|tomotv|voice|studio|desk|widget|overlay|claudia|hack|grok bot|tomo-ai\.fun)\b/i;

export function normalizeQuery(text: string): string {
  return text.toLowerCase().replace(/[?!.,'’]/g, " ").replace(/\s+/g, " ").trim();
}

function wordHit(q: string, keyword: string): boolean {
  const k = keyword.toLowerCase();
  const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Phrase matches must not be a prefix of a longer name ("what is tomo" vs "what is tomo desk").
  if (k.includes(" ")) return new RegExp(`(?:^|\\s)${esc}(?:$|\\s*[?!]*$)`).test(q);
  if (k.startsWith("$")) return q.includes(k);
  return new RegExp(`(?:^|\\s|\\$)${esc}(?:$|\\s|\\?)`).test(q);
}

/**
 * Pick a knowledge topic, or null when the question should go to CoinGecko
 * (a ticker and a price/market reading) or when nothing matches.
 */
export function matchKnowledge(text: string, pack: KnowledgePack = BUNDLED_PACK): KnowledgeTopic | null {
  const q = normalizeQuery(text);
  if (!q) return null;
  const wantsPrice = PRICE.test(q);
  const wantsCa = CA_Q.test(q);
  if (wantsPrice && !wantsCa && !PROJECT.test(q)) return null;

  let best: { topic: KnowledgeTopic; score: number } | null = null;
  for (const topic of pack.topics) {
    let score = 0;
    for (const k of topic.keywords) {
      if (wordHit(q, k)) score += k.includes(" ") || k.startsWith("$") ? 4 : k.length <= 2 ? 1 : 2;
    }
    if (topic.id === "token" && wantsCa) score += 3;
    if (score > 0 && (!best || score > best.score)) best = { topic, score };
  }
  if (!best) return null;
  if (best.score < 2) return null;
  return best.topic;
}

export function factsForTopic(topic: KnowledgeTopic): string {
  return [`Topic: ${topic.title}`, ...topic.facts, "Links:", ...topic.links.map((l) => `${l.label}: ${l.url}`)].join("\n");
}

const FORBIDDEN = /\b(WIB|Jakarta|Indonesia|OpenPets|mopen)\b/gi;

export function guardCopy(s: string): string {
  return s.replace(FORBIDDEN, "").replace(/[\u2014\u2013]/g, ", ").replace(/\s+/g, " ").trim();
}

export async function loadPack(env: Env): Promise<KnowledgePack> {
  const override = await cacheGet<KnowledgePack>(env, "knowledge:pack", true);
  if (override && Array.isArray(override.topics) && override.topics.length) return override;
  return BUNDLED_PACK;
}
