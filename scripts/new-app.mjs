#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const usage = 'Usage: node scripts/new-app.mjs <dir> --name "Atlas" --identifier app.atlas [--slug atlas] [--repo owner/repo] [--description "..."]';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: "string" },
    identifier: { type: "string" },
    slug: { type: "string" },
    repo: { type: "string" },
    description: { type: "string" },
  },
});

function fail(message) {
  console.error(message);
  process.exit(1);
}

const [dir] = positionals;
if (!dir || !values.name || !values.identifier) fail(usage);

const name = values.name.trim();
const identifier = values.identifier.trim();
const slug = (values.slug ?? name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const snake = slug.replace(/-/g, "_");
const repo = values.repo ?? "OWNER/REPO";
const description = values.description ?? `${name}, built on Mid`;

if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(identifier)) fail(`Identifier must look like app.example, got "${identifier}".`);
if (!/^[a-z][a-z0-9-]*$/.test(slug)) fail(`Slug must start with a letter, got "${slug}".`);
if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) fail(`Repo must look like owner/repo, got "${repo}".`);

const mid = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(dir);
if (existsSync(target) && readdirSync(target).length > 0) fail(`${target} exists and is not empty.`);
if (target.startsWith(mid + sep)) fail("Create the app outside of the mid folder, for example next to it.");

const kit = relative(target, mid).split(sep).join("/");
const read = (path) => readFileSync(join(mid, path), "utf8");
const write = (path, text) => {
  mkdirSync(dirname(join(target, path)), { recursive: true });
  writeFileSync(join(target, path), text);
};
const edit = (path, change) => write(path, change(readFileSync(join(target, path), "utf8")));

const skip = new Set(["node_modules", "dist", "target", "schemas", "build", ".gradle", ".DS_Store", "keystore.properties", "local.properties"]);
cpSync(join(mid, "app"), target, { recursive: true, filter: (src) => !skip.has(src.split(sep).pop()) });
for (const path of ["Cargo.lock", ".editorconfig", "rust-toolchain.toml", "LICENSE", ".husky/pre-commit", "scripts/third_party_notices.sh", "scripts/glf.json"]) {
  cpSync(join(mid, path), join(target, path));
}
cpSync(join(mid, ".github"), join(target, ".github"), { recursive: true });

const binary = /\.(png|webp|icns|ico|jar|woff2?)$/;
const replacements = [
  ["app.mid.template", identifier],
  ["Starting point for a new Mid app", description],
  ["mid_app_lib", `${snake}_lib`],
  ["Theme.mid_app", `Theme.${snake}`],
  ["mid-app", slug],
  ["Mid-App_", `${name.replace(/\s+/g, "-")}_`],
  ["Mid App", name],
  ["OWNER/REPO", repo],
];

function walk(path) {
  for (const entry of readdirSync(path)) {
    const full = join(path, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (!binary.test(entry)) {
      const text = readFileSync(full, "utf8");
      const next = replacements.reduce((acc, [from, to]) => acc.split(from).join(to), text);
      if (next !== text) writeFileSync(full, next);
    }
  }
}
walk(target);

renameSync(join(target, "src-tauri/src/bin/mid-app-mcp.rs"), join(target, `src-tauri/src/bin/${slug}-mcp.rs`));
for (const base of ["src-tauri/gen/android/app/src/main/java", "src-tauri/gen/android/buildSrc/src/main/java"]) {
  const from = join(target, base, "app/mid/template");
  const to = join(target, base, ...identifier.split("."));
  const moved = join(target, base, ".moving");
  renameSync(from, moved);
  rmSync(join(target, base, "app"), { recursive: true, force: true });
  mkdirSync(dirname(to), { recursive: true });
  renameSync(moved, to);
}

edit("src-tauri/src/lib.rs", (s) => s.replace('include_str!("../../../CHANGELOG.md")', 'include_str!("../../CHANGELOG.md")'));
edit("src-tauri/tauri.conf.json", (s) => s.replace('"../../LICENSE"', '"../LICENSE"'));
edit("vite.config.ts", (s) =>
  s.replace(/  cacheDir: .*\n/, "").replace("  clearScreen: false,\n", '  clearScreen: false,\n  resolve: { dedupe: ["react", "react-dom", "@tauri-apps/api"] },\n'),
);
edit("vitest.config.ts", (s) => s.replace(/  cacheDir: .*\n/, '  resolve: { dedupe: ["react", "react-dom", "@tauri-apps/api"] },\n'));

const base = JSON.parse(read("tsconfig.base.json"));
write("tsconfig.json", JSON.stringify({ ...base, include: ["src"] }, null, 2) + "\n");

const cargo = read("Cargo.toml");
const section = (title) => cargo.split(`[${title}]\n`)[1].split("\n[")[0].trim();
const midRepo = section("workspace.package").match(/repository = "(.*)"/)[1];
const workspacePackage = section("workspace.package").split(midRepo).join(`https://github.com/${repo}`);
const workspaceDeps = section("workspace.dependencies").replace('path = "crates/mid-core"', `path = "${kit}/crates/mid-core"`);
write(
  "Cargo.toml",
  `[workspace]\nresolver = "2"\nmembers = ["src-tauri"]\n\n[workspace.package]\n${workspacePackage}\n\n[workspace.dependencies]\n${workspaceDeps}\n`,
);

const rootPkg = JSON.parse(read("package.json"));
const appPkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
appPkg.author = rootPkg.author;
appPkg.engines = rootPkg.engines;
appPkg.scripts = { ...appPkg.scripts, prepare: rootPkg.scripts.prepare, notices: rootPkg.scripts.notices };
appPkg.dependencies["@mid/ui"] = `file:${kit}/packages/mid-ui`;
appPkg.devDependencies = Object.fromEntries(
  Object.entries({ ...appPkg.devDependencies, ...rootPkg.devDependencies }).sort(([a], [b]) => a.localeCompare(b)),
);
write("package.json", JSON.stringify(appPkg, null, 2) + "\n");

write(".gitignore", read(".gitignore").replace("app/src-tauri/gen/schemas/", "src-tauri/gen/schemas/"));
edit("scripts/third_party_notices.sh", (s) =>
  s
    .split("app/src-tauri/")
    .join("src-tauri/")
    .replace("--input app/package.json --input packages/mid-ui/package.json", `--input package.json --input ${kit}/packages/mid-ui/package.json`),
);

const kitCheckout = ["        run: |", `          git clone --depth 1 ${midRepo} ${kit}`, `          npm ci --prefix ${kit}`, "          npm ci"].join("\n");
for (const file of ["ci.yml", "release.yml"]) {
  edit(`.github/workflows/${file}`, (s) =>
    s
      .split("app/src-tauri/")
      .join("src-tauri/")
      .replace(/ +projectPath: app\n/g, "")
      .split("        run: npm ci")
      .join(kitCheckout),
  );
}
edit(".github/ISSUE_TEMPLATE/config.yml", (s) => s.replace(midRepo.replace("https://github.com/", ""), repo));
edit(".github/pull_request_template.md", (s) =>
  s
    .split("\n")
    .filter((line) => !line.includes("`mid-core` or `@mid/ui`"))
    .join("\n"),
);

write("CHANGELOG.md", "# Changelog\n\n## Unreleased\n\n- First version, created from the Mid template\n");
write(
  "README.md",
  `# ${name}\n\n${description}.\n\nBuilt on [Mid](${midRepo}), which is expected at \`${kit}\`.\n\n## Development\n\n\`\`\`sh\nnpm install\nnpm run tauri dev\n\`\`\`\n\n## License\n\n[AGPL-3.0](LICENSE)\n`,
);

console.log(`Created ${name} in ${target}`);
console.log(`Kit: ${kit}`);
console.log("Next: see docs/new-app.md in mid, from step 2 on.");
