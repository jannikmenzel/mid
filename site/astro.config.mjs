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
    build: {
      assetsInlineLimit: 0,
    },
  },
});
