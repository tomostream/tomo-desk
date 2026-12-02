/** Public settings only. Nothing secret ever ships in the app. */
export const API_BASE: string = (import.meta.env.VITE_API_BASE as string | undefined) || "https://tomo-desk-api.gooddevweb3.workers.dev";
export const DASHBOARD_URL = "https://desk.tomo-ai.fun";
export const APP_VERSION = "0.1.0";
