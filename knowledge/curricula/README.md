# Local curriculum PDFs

Place official, student-authorized AAU bachelor curriculum PDFs in this folder. Supported starter programmes are Robotics and Artificial Intelligence (RAI), International Business and Economics (IBEC), and Digital Media, Culture, and Communication (DMCC / DMC²). Version-specific PDFs may be placed here at the same time; they remain separate sources.

Run `pnpm curricula:index` from the project root after adding or replacing a PDF. The command extracts text and table-like rows locally, records page references, and writes structured JSON under `knowledge/curricula-index/`. It reuses the previous extraction when the PDF and its metadata sidecar are unchanged. No network or OpenAI request is made.

If a filename or the PDF title does not identify its programme/version clearly, add a sidecar next to it, for example `ibec.pdf.meta.json`:

```json
{
  "programme": "IBEC",
  "programmeCode": "",
  "curriculumVersion": "2024",
  "effectiveDate": "2024-10-01",
  "validFromYear": 2024,
  "validToYear": 2026,
  "degreeEcts": 180,
  "officialUrl": ""
}
```

Only enter dates, programme codes, ECTS totals, and official AAU URLs when the PDF or an authoritative AAU source supports them. Sidecar values are metadata; they do not override text or resolve a transition rule by themselves. Course rows and requirement classifications remain source-linked review candidates, especially when table layout is complex. Scanned PDFs are not OCR processed.
