import { defineConfig } from "vite";
import { resolve } from "node:path";

// Two pages: the transparent Tomo window and the control panel.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, fs: { allow: [".."] } },
  envPrefix: ["VITE_"],
  build: {
    target: "es2022",
    rollupOptions: { input: { main: resolve(__dirname, "index.html"), panel: resolve(__dirname, "panel.html") } },
  },
  test: { include: ["src/**/*.test.ts"] },
});
