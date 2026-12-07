import tailwindcss from "@tailwindcss/vite";
import { midUi } from "@mid/ui/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://mid.jannikmenzel.me",
  output: "static",
  trailingSlash: "always",
  compressHTML: true,
  build: {
    format: "directory",
    assets: "_astro",
  },
  vite: {
    plugins: [tailwindcss(), midUi()],
    server: {
      proxy: {
        "^/[a-z]+/latest\\.json$": { target: "https://mid.jannikmenzel.me", changeOrigin: true },
      },
    },
    build: {
      assetsInlineLimit: 0,
    },
  },
});
