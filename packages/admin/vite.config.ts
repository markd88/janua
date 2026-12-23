import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/admin/",
  root: "src",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // The server lets browsers keep files with a hash in this format for a year.
        hashCharacters: "hex",
        entryFileNames: "admin.js",
        chunkFileNames: "admin-[hash].js",
        assetFileNames: "admin-[hash][extname]",
      },
    },
  },
});
