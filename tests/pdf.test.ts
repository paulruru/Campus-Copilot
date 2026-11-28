import { describe, expect, it } from "vitest";
import { extractPdfBuffer, parseCurriculumText } from "../packages/curriculum/src/pdf.js";

function samplePdf(): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length 52 >>\nstream\nBT /F1 12 Tf 20 100 Td (AAU curriculum sample) Tj ET\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf));
}

describe("PDF text extraction", () => {
  it("extracts page-numbered text from a local PDF without network access", async () => {
    const extracted = await extractPdfBuffer(samplePdf());
    expect(extracted.text).toContain("Page 1:");
    expect(extracted.text).toContain("AAU curriculum sample");
  });

  it("labels basic curriculum row candidates as review-required", () => {
    const parsed = parseCurriculumText("Page 2:\n311.200 Analysis I VO 4 ECTS");
    expect(parsed.candidates[0]).toMatchObject({ courseId: "311.200", courseType: "VO", ects: 4, reviewRequired: true });
    expect(parsed.warnings[0]).toContain("Verify every course");
  });
});
