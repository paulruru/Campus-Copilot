import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCurriculumIndex } from "../packages/curriculum/src/indexing.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const result = await buildCurriculumIndex(projectRoot);
const documents = result.manifest.documents;
console.log(result.changed ? "Curriculum index updated locally." : "Curriculum sources are unchanged; the cached index was reused.");
console.log(`${documents.length} PDF document(s): ${result.processed} processed, ${result.reused} reused.`);
if (!documents.length) console.log("No curriculum PDFs found yet. Add the official PDFs under knowledge/curricula/ and run pnpm curricula:index again.");
for (const document of documents) {
  console.log(`- ${document.filename}: ${document.programmeName || "programme unclear"}; ${document.curriculumVersion || "version unclear"}; ${document.pageCount} pages${document.error ? `; ERROR: ${document.error}` : ""}`);
}
