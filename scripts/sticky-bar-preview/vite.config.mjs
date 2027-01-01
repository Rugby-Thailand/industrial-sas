import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const repository = resolve(root, "../..");

export default defineConfig({
  root,
  // Its own cache, so it never fights with another preview.
  cacheDir: resolve(repository, "node_modules/.vite-sticky-bar-preview"),
  plugins: [react()],
  resolve: { alias: { "@": resolve(repository, "src") } },
  server: { host: "127.0.0.1", strictPort: true, fs: { allow: [repository] } },
});
