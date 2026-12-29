#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const usage = 'Usage: npm run new-app -- --name "Atlas" --identifier app.atlas [--slug atlas] [--description "..."]';

const { values } = parseArgs({
  options: {
    name: { type: "string" },
    identifier: { type: "string" },
    slug: { type: "string" },
    description: { type: "string" },
  },
});

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!values.name || !values.identifier) fail(usage);

const name = values.name.trim();
const identifier = values.identifier.trim();
const slug = (values.slug ?? name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const snake = slug.replace(/-/g, "_");
const description = values.description ?? `${name}, built on Mid`;

if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(identifier)) fail(`Identifier must look like app.example, got "${identifier}".`);
if (!/^[a-z][a-z0-9-]*$/.test(slug)) fail(`Slug must start with a letter, got "${slug}".`);
if (slug === "mid-app") fail('The slug "mid-app" belongs to the template.');

const mid = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const folder = `apps/${slug}`;
const target = join(mid, folder);
if (existsSync(target)) fail(`${folder} exists already.`);

const edit = (path, change) => writeFileSync(join(target, path), change(readFileSync(join(target, path), "utf8")));

const skip = new Set(["node_modules", "dist", "target", "schemas", "build", ".gradle", ".DS_Store", "keystore.properties", "local.properties"]);
cpSync(join(mid, "app"), target, { recursive: true, filter: (src) => !skip.has(src.split(sep).pop()) });

const binary = /\.(png|webp|icns|ico|jar|woff2?)$/;
const replacements = [
  ["app.mid.template", identifier],
  ["Starting point for a new Mid app", description],
  ["mid_app_lib", `${snake}_lib`],
  ["Theme.mid_app", `Theme.${snake}`],
  ["mid-app", slug],
  ["Mid-App_", `${name.replace(/\s+/g, "-")}_`],
  ["Mid App", name],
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
edit("src-tauri/tauri.conf.json", (s) => s.replace('"../../LICENSE"', '"../../../LICENSE"'));
edit("tsconfig.json", (s) => s.replace('"../tsconfig.base.json"', '"../../tsconfig.base.json"'));
for (const file of ["vite.config.ts", "vitest.config.ts"]) {
  edit(file, (s) => s.replace('"../node_modules/.vite/app"', `"../../node_modules/.vite/${slug}"`));
}
edit("package.json", (s) => {
  const pkg = JSON.parse(s);
  pkg.homepage = `https://github.com/jannikmenzel/mid/tree/main/${folder}#readme`;
  pkg.repository = { type: "git", url: "git+https://github.com/jannikmenzel/mid.git", directory: folder };
  pkg.bugs = { url: "https://github.com/jannikmenzel/mid/issues" };
  return JSON.stringify(pkg, null, 2) + "\n";
});

const cargoPath = join(mid, "Cargo.toml");
const cargo = readFileSync(cargoPath, "utf8");
writeFileSync(cargoPath, cargo.replace(/members = \[(.*)\]/, (_, list) => `members = [${list}, "${folder}/src-tauri"]`));

writeFileSync(join(target, "CHANGELOG.md"), "# Changelog\n\n## [Unreleased]\n\n- First version, created from the Mid template\n");
writeFileSync(
  join(target, "README.md"),
  `# ${name}\n\n${description}.\n\n## Development\n\n\`\`\`sh\nnpm install\nnpm run tauri -w ${folder} -- dev\n\`\`\`\n`,
);

console.log(`Created ${name} in ${folder}`);
console.log("Next: npm install, then see docs/new-app.md from step 2 on.");
