import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { basename, resolve } from "node:path";

const version = process.argv[2];
const notes = process.argv[3] ?? "";
const setupExe = process.argv[4];
const sigPath = process.argv[5];
const outPath = process.argv[6] ?? "latest.json";

if (!version || !setupExe || !sigPath) {
  console.error(
    "Usage: node scripts/write-latest-json.mjs <version> <notes> <setup.exe> <setup.exe.sig> [out.json]",
  );
  process.exit(1);
}

if (!existsSync(setupExe) || !existsSync(sigPath)) {
  console.error("Installer or signature file is missing.");
  process.exit(1);
}

const signature = readFileSync(sigPath, "utf8").trim();
// GitHub release assets replace spaces with dots.
const fileName = basename(setupExe).replaceAll(" ", ".");
const url = `https://github.com/eminemgis/simple-layout-switcher/releases/download/v${version}/${fileName}`;

const latest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url,
    },
  },
};

writeFileSync(resolve(outPath), `${JSON.stringify(latest, null, 2)}\n`);
console.log(`Wrote ${outPath} for ${fileName}`);
