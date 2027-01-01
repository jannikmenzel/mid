import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { midUi } from "@mid/ui/vite";
import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss(), midUi()],
  assetsInclude: ["**/*.gz"],
  clearScreen: false,
  cacheDir: "../../node_modules/.vite/midmark",
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "safari15",
    sourcemap: false,
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|pfb|bcmap|wasm)$/.test(file) ? false : undefined),
  },
});
