import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { searchForWorkspaceRoot } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const FILES = {
  "theme-init.js": "text/javascript",
  "grain.png": "image/png",
  "fonts/hedvig-letters-serif-latin-400-normal.woff2": "font/woff2",
  "fonts/OFL.txt": "text/plain",
};
const FONT = "/fonts/hedvig-letters-serif-latin-400-normal.woff2";

export function midUi() {
  return {
    name: "mid-ui",
    config(config) {
      return { server: { fs: { allow: [searchForWorkspaceRoot(config.root ?? process.cwd()), join(root, "..", "..")] } } };
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0].slice(1);
        const type = FILES[path];
        if (!type) return next();
        res.setHeader("Content-Type", type);
        res.end(readFileSync(join(root, "public", path)));
      });
    },
    generateBundle() {
      for (const path of Object.keys(FILES)) {
        this.emitFile({ type: "asset", fileName: path, source: readFileSync(join(root, "public", path)) });
      }
    },
    transformIndexHtml() {
      return [
        { tag: "script", attrs: { src: "/theme-init.js" }, injectTo: "head-prepend" },
        { tag: "link", attrs: { rel: "preload", href: FONT, as: "font", type: "font/woff2", crossorigin: "" }, injectTo: "head" },
        { tag: "style", children: readFileSync(join(root, "src", "splash.css"), "utf8"), injectTo: "head" },
      ];
    },
  };
}
