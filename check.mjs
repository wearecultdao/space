import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const required = [
  "index.html", "styles.css", "config.js", "unicrypt-wallets.js", "data-service.js",
  "supply-model.js", "supply-packing.js", "scene.js", "app.js"
];
const contents = new Map();

for (const file of required) {
  const absolute = path.join(root, file);
  contents.set(file, await fs.readFile(absolute, "utf8"));
}

const html = contents.get("index.html");
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicates.length) throw new Error(`Duplicate ids: ${[...new Set(duplicates)].join(", ")}`);

for (const ref of ["styles.css", "app.js"]) {
  if (!html.includes(ref)) throw new Error(`index.html does not reference ${ref}`);
}

for (const file of ["config.js", "unicrypt-wallets.js", "data-service.js", "supply-model.js", "supply-packing.js", "scene.js", "app.js"]) {
  const source = contents.get(file);
  if (/\b(?:TODO|FIXME)\b/.test(source)) throw new Error(`${file} still contains TODO/FIXME markers`);
  if (/\b(?:privateKey|apiKey)\s*[:=]\s*["'][^"']+/i.test(source)) throw new Error(`${file} appears to contain a secret`);
}

console.log(`Static checks passed (${required.length} files, ${ids.length} unique ids).`);
