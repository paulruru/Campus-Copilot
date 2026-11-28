export type ExtractedPdfPage = { page: number; text: string; lines: string[]; tableRows: string[][] };

export async function extractPdfPages(buffer: Uint8Array): Promise<ExtractedPdfPage[]> {
  if (buffer.byteLength > 10 * 1024 * 1024) throw new Error("PDF exceeds the 10 MB safety limit.");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: buffer, disableWorker: true, useSystemFonts: true } as never).promise;
  if (doc.numPages > 200) throw new Error("PDF exceeds the 200-page safety limit.");
  const pages: ExtractedPdfPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const items = content.items.flatMap((item) => "str" in item && item.str.trim() ? [{ text: item.str.trim(), x: Number(item.transform?.[4] ?? 0), y: Number(item.transform?.[5] ?? 0), width: Number(item.width ?? 0) }] : []);
    items.sort((a, b) => Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x);
    const rows: Array<{ y: number; items: typeof items }> = [];
    for (const item of items) {
      let row = rows.find((candidate) => Math.abs(candidate.y - item.y) < 2.5);
      if (!row) { row = { y: item.y, items: [] }; rows.push(row); }
      row.items.push(item);
    }
    const orderedRows = rows.sort((a, b) => b.y - a.y);
    const lines = orderedRows.map((row) => row.items.sort((a, b) => a.x - b.x).map((item) => item.text).join(" ").replace(/\s+/g, " ").trim()).filter(Boolean);
    const tableRows = orderedRows.flatMap((row) => {
      const sorted = [...row.items].sort((a, b) => a.x - b.x);
      const cells: string[] = [];
      let current = "";
      let right = Number.NEGATIVE_INFINITY;
      for (const item of sorted) {
        if (current && item.x - right > 30) { cells.push(current.trim()); current = ""; }
        current = `${current} ${item.text}`.trim();
        right = item.x + item.width;
      }
      if (current) cells.push(current.trim());
      return cells.length >= 2 ? [cells] : [];
    });
    pages.push({ page: n, text: lines.join("\n"), lines, tableRows });
  }
  return pages;
}

export async function extractPdfBuffer(buffer: Uint8Array): Promise<{ text: string; pages: number }> {
  const extractedPages = await extractPdfPages(buffer);
  return { text: extractedPages.map((page) => `Page ${page.page}:\n${page.text}`).join("\n\n").slice(0, 300_000), pages: extractedPages.length };
}

export type CurriculumCandidate = { courseId?: string; title: string; courseType?: string; ects?: number; semester?: number; reviewRequired: true };

export function parseCurriculumText(text: string): { candidates: CurriculumCandidate[]; warnings: string[] } {
  const candidates: CurriculumCandidate[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/).map((line) => line.replace(/^Page\s+\d+:\s*/i, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  for (const line of lines) {
    const ects = /(?:^|\s)(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:ECTS|ECTS-Punkte|Credits)\b/i.exec(line);
    const type = /\b(VO|KS|UE|TU|SE|PS|VU|VK|EX|PR|PV)\b/i.exec(line)?.[1]?.toUpperCase();
    const courseId = /\b(\d{3}\.\d{3})\b/.exec(line)?.[1];
    const semester = /\b([1-9])\.?\s*(?:semester|sem\.)\b/i.exec(line)?.[1];
    if (!ects || (!type && !courseId)) continue;
    const title = line.replace(/Page\s+\d+:\s*/i, "").replace(courseId || "", "").replace(type || "", "").replace(ects[0], "").replace(/\b[1-9]\.??\s*semester\b/i, "").replace(/[|;·]+/g, " ").replace(/\s+/g, " ").trim();
    if (title.length < 3) continue;
    const key = `${courseId || ""}|${title.toLocaleLowerCase()}|${type || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ ...(courseId ? { courseId } : {}), title, ...(type ? { courseType: type } : {}), ects: Number(ects[1]!.replace(",", ".")), ...(semester ? { semester: Number(semester) } : {}), reviewRequired: true });
  }
  return { candidates: candidates.slice(0, 300), warnings: candidates.length ? ["These are text-pattern candidates only. Verify every course, component, ECTS value, semester, and prerequisite against the complete applicable curriculum before planning."] : ["No simple course rows were recognized. This PDF may have complex tables or scanned pages; review its extracted text or enter verified curriculum data manually."] };
}
