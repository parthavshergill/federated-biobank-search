import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Plain files, so any web server can host them. `pnpm --filter @fbs/search dev` serves
// them with live reload and passes the API on to a search server on this machine.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true },
  server: { proxy: { "/api": process.env.SEARCH_URL ?? "http://localhost:8081" } },
});
