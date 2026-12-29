import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = new URL(".", import.meta.url).pathname;
export default defineConfig({
  root: here,
  plugins: [react()],
  build: {
    outDir: new URL("../../dist/share", import.meta.url).pathname, emptyOutDir: true, target: "es2022", assetsInlineLimit: 0, modulePreload: { polyfill: false },
    rollupOptions: { input: `${here}link.html` },
  },
});
