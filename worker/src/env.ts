export interface Env {
  DB: D1Database;
  AI?: Ai;
  COINGECKO_API_KEY?: string;
  COINGECKO_PLAN?: string; // "demo" or "pro"
  SOLANA_RPC_URL?: string;
  TREASURY_ADDRESS?: string;
  /** "true" switches on invoices and paid tiers. Ships off: while off, every caller gets every feature. */
  PAYMENTS_ENABLED?: string;
  SIWS_DOMAINS?: string;
  DASHBOARD_URL?: string;
  FREE_DELAY_MINUTES?: string;
  RATE_LIMIT_OFF?: string; // tests only
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export const paymentsOn = (env: Env): boolean => env.PAYMENTS_ENABLED === "true";
