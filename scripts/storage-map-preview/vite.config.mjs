import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const repository = resolve(root, "../..");

export default defineConfig({
  root,
  // Its own cache, so it never fights with another preview.
  cacheDir: resolve(repository, "node_modules/.vite-storage-map-preview"),
  plugins: [react()],
  resolve: { alias: { "@": resolve(repository, "src") } },
  define: {
    "process.env.NEXT_PUBLIC_APP_URL": JSON.stringify("http://localhost:3191"),
  },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.STORAGE_MAP_PREVIEW_PORT ?? 3191),
    strictPort: true,
    fs: { allow: [repository] },
  },
});
