import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { build as esbuild } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const appRoot = import.meta.dirname;
const dist = resolve(appRoot, "dist");

export default defineConfig({
  root: appRoot,
  plugins: [
    react(),
    {
      name: "campus-copilot-extension-bundles",
      async closeBundle() {
        await mkdir(dist, { recursive: true });
        await Promise.all([
          esbuild({ entryPoints: [resolve(appRoot, "src/background.ts")], outfile: resolve(dist, "background.js"), bundle: true, format: "esm", target: "chrome120" }),
          esbuild({ entryPoints: [resolve(appRoot, "src/content.ts")], outfile: resolve(dist, "content.js"), bundle: true, format: "iife", target: "chrome120" }),
          copyFile(resolve(appRoot, "manifest.json"), resolve(dist, "manifest.json")),
        ]);
      },
    },
  ],
  build: {
    outDir: dist,
    emptyOutDir: true,
    rollupOptions: { input: resolve(appRoot, "sidepanel.html") },
  },
});
