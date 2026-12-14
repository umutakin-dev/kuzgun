// Copies the bundled PDF.js runtime into extension/pdf/ (000108).
//
//   npm run build
//
// MV3 extensions cannot load code from a CDN, so pdfjs-dist's ES module
// runtime, worker, and CMap tables (needed for CJK text extraction) are
// copied here from node_modules. The output is generated and gitignored.
import { cp, mkdir, readFile, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "extension", "pdf");
const require = createRequire(import.meta.url);

const pdfPkgJson = require.resolve("pdfjs-dist/package.json");
const PDF_PACKAGE = path.dirname(pdfPkgJson);
const { version: PDF_VERSION } = JSON.parse(await readFile(pdfPkgJson, "utf8"));

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) {
  await cp(path.join(PDF_PACKAGE, "build", file), path.join(OUT, file));
}
await cp(path.join(PDF_PACKAGE, "cmaps"), path.join(OUT, "cmaps"), { recursive: true });

const kb = async (p) => Math.round((await stat(p)).size / 1024);
console.log(`pdfjs-dist ${PDF_VERSION} bundled`);
console.log(`  pdf/pdf.min.mjs        ${await kb(path.join(OUT, "pdf.min.mjs"))}KB`);
console.log(`  pdf/pdf.worker.min.mjs ${await kb(path.join(OUT, "pdf.worker.min.mjs"))}KB`);
