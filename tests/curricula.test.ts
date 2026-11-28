import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeCurriculumDocument, buildCurriculumIndex, loadCurriculumManifest, type CurriculumManifest, type CurriculumManifestEntry, type IndexedCurriculum } from "../packages/curriculum/src/indexing.js";
import { answerCurriculumQuestion, prepareCurriculumPlannerRows, resolveCurriculum } from "../packages/curriculum/src/query.js";
import { recognizeProgramme } from "../packages/curriculum/src/programmes.js";

const tempRoots: string[] = [];

afterEach(async () => { await Promise.all(tempRoots.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

function sourceDocument(filename = "rai-2024.pdf"): IndexedCurriculum {
  return analyzeCurriculumDocument({
    filename,
    relativePath: filename,
    sha256: "a".repeat(64),
    pages: [{ page: 4, text: [
      "Robotics and Artificial Intelligence bachelor curriculum",
      "Curriculum version 2024",
      "Effective from WS 2024",
      "The degree comprises 180 ECTS",
      "Anhang",
      "Recommended Study Plan",
      "1st semester",
      "Pflichtfach 311.200 Analysis I VO 4 ECTS",
      "Wahlpflichtfach 311.201 Robotics Lab UE 3 ECTS",
      "Voraussetzung 311.200: 311.100",
    ].join("\n"), lines: [], tableRows: [] }],
  });
}

function entryFor(document: IndexedCurriculum, indexFile = "docs/rai.json"): CurriculumManifestEntry {
  return {
    id: document.id, indexFile, filename: document.source.filename, relativePath: document.source.relativePath,
    sha256: document.source.sha256, metadataHash: "metadata", pageCount: document.source.pages,
    programmeKey: document.programmeKey, programmeName: document.programmeName,
    programmeCode: document.programmeCode, curriculumVersion: document.curriculumVersion,
    effectiveDate: document.effectiveDate, validFromYear: document.validFromYear,
    validToYear: document.validToYear, degreeEcts: document.degreeEcts,
    transitionalProvisionPages: document.transitionalProvisionPages,
  };
}

function sampleCurriculumPdf(text: string): Buffer {
  const escaped = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = `BT /F1 12 Tf 20 100 Td (${escaped}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "ascii");
}

describe("local curriculum knowledge base", () => {
  it("recognizes the requested programme aliases", () => {
    expect(recognizeProgramme("Robotics & AI")?.key).toBe("rai");
    expect(recognizeProgramme("International Business and Economics (IBEC)")?.key).toBe("ibec");
    expect(recognizeProgramme("DMC² / DMC2")?.key).toBe("dmcc");
    expect(recognizeProgramme("RAI and IBEC" )).toBeUndefined();
  });

  it("extracts version, effective date, ECTS, semester rows, requirements, and prerequisites with page references", () => {
    const document = sourceDocument();
    expect(document).toMatchObject({ programmeKey: "rai", curriculumVersion: "2024", effectiveDate: "2024-10-01", validFromYear: 2024, degreeEcts: 180 });
    expect(document.courses).toEqual(expect.arrayContaining([
      expect.objectContaining({ courseId: "311.200", title: "Analysis I", courseType: "VO", ects: 4, semester: 1, requirementKind: "mandatory", page: 4, reviewRequired: true, prerequisiteCourseIds: ["311.100"] }),
      expect.objectContaining({ courseId: "311.201", title: "Robotics Lab", courseType: "UE", ects: 3, semester: 1, requirementKind: "elective", page: 4 }),
    ]));
  });

  it("reads course data from locally extracted table rows with semantic headers", () => {
    const document = analyzeCurriculumDocument({
      filename: "ibec.pdf", relativePath: "ibec.pdf", sha256: "b".repeat(64),
      pages: [{ page: 9, text: "Appendix\n1st semester", lines: [], tableRows: [
        ["Course Name", "Course Type", "ECTS", "Semester", "Requirement"],
        ["Business Mathematics", "VO", "5", "1", "Pflicht"],
      ] }],
    });
    expect(document.courses).toEqual([expect.objectContaining({ title: "Business Mathematics", courseType: "VO", ects: 5, semester: 1, requirementKind: "mandatory", page: 9 })]);
  });

  it("reads AAU version metadata and effective dates split across German PDF lines", () => {
    const document = analyzeCurriculumDocument({
      filename: "robotics-ai.pdf", relativePath: "robotics-ai.pdf", sha256: "c".repeat(64),
      pages: [{ page: 1, text: [
        "Curriculum für das Bachelorstudium Robotics and Artificial Intelligence",
        "Kennzahl UL 033 295",
        "(Version 22W.2)",
        "Datum des In-Kraft-Tretens",
        "1. Oktober 2022",
        "1. Änderung: Mitteilungsblatt vom 19.06.2026, gültig ab 1.10.2026",
        "Der Umfang des Bachelorstudiums beträgt 180 European Credit Transfer System-Anrechnungspunkte (ECTS-AP).",
      ].join("\n"), lines: [], tableRows: [] }],
    });
    expect(document).toMatchObject({
      programmeKey: "rai", programmeCode: "UL 033 295", curriculumVersion: "22W.2",
      effectiveDate: "2022-10-01", validFromYear: 2022, degreeEcts: 180,
    });
    expect(document.warnings.join(" ")).toContain("amendment effective 2026-10-01");
  });

  it("recovers course rows from AAU tables with uneven columns and combined ECTS values", () => {
    const document = analyzeCurriculumDocument({
      filename: "robotics-ai.pdf", relativePath: "robotics-ai.pdf", sha256: "d".repeat(64),
      pages: [{ page: 8, text: "Pflichtfächer und Lehrveranstaltungen", lines: [], tableRows: [
        ["LV-Bezeichnung", "LV-Art SSt ECTS-AP"],
        ["1 Robotics", "1.1 Introduction to Robotics VI", "1", "0,5"],
        ["2 Mathematics", "2.1 Analysis 1 for Engineers", "VO + UE 5 + 2 7,5 + 3"],
        ["Requirement summary", "180 ECTS-AP"],
      ] }],
    });
    expect(document.courses).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Introduction to Robotics", courseType: "VI", ects: 0.5, page: 8 }),
      expect.objectContaining({ title: "Analysis 1 for Engineers", courseType: "VO+UE", ects: 10.5, page: 8 }),
    ]));
    expect(document.courses).toHaveLength(2);
  });

  it("does not choose the newest version when more than one local version is ambiguous", () => {
    const first = entryFor(sourceDocument("rai-2021.pdf"));
    first.curriculumVersion = "2021";
    first.validFromYear = 2020;
    first.validToYear = 2022;
    first.transitionalProvisionPages = [];
    const second = entryFor(sourceDocument("rai-2024.pdf"));
    second.curriculumVersion = "2024";
    second.validFromYear = 2023;
    second.validToYear = 2026;
    second.transitionalProvisionPages = [];
    const manifest: CurriculumManifest = { schemaVersion: 1, generatedAt: "test", documents: [first, second] };
    expect(resolveCurriculum(manifest, "RAI").status).toBe("ambiguous");
    const olderCohort = resolveCurriculum(manifest, "RAI", 2021);
    expect(olderCohort.status).toBe("ambiguous");
    expect(olderCohort.warnings.join(" ")).toContain("prior-cohort curriculum is not included");
    expect(resolveCurriculum(manifest, "RAI", undefined, "2024").selected?.curriculumVersion).toBe("2024");
  });

  it("answers locally with source pages and prepares planner rows without inventing timetable data", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "campus-curricula-query-"));
    tempRoots.push(projectRoot);
    const document = sourceDocument();
    const entry = entryFor(document);
    await mkdir(join(projectRoot, "knowledge", "curricula-index", "docs"), { recursive: true });
    await writeFile(join(projectRoot, "knowledge", "curricula-index", "docs", "rai.json"), JSON.stringify(document));
    const manifest: CurriculumManifest = { schemaVersion: 1, generatedAt: "test", documents: [entry] };
    await writeFile(join(projectRoot, "knowledge", "curricula-index.json"), JSON.stringify(manifest));

    const answer = await answerCurriculumQuestion({ projectRoot, manifest, question: "What subjects should I take in my first semester?", programme: "Robotics and Artificial Intelligence", studyStartYear: 2025 });
    expect(answer?.answer).toContain("Analysis I");
    expect(answer?.answer).toContain("Analysis I");
    expect(answer?.answer).toContain("rai-2024.pdf, p. 4");
    expect(answer?.answer).toContain("still require review");

    const prepared = prepareCurriculumPlannerRows({ document, requestText: "Plan my first semester", completedCourseIds: ["311.200"], offerings: [], registeredCourseIds: [] });
    expect(prepared.courses.map((course) => course.courseId)).toEqual(["311.201"]);
    expect(prepared.courses[0]?.groups).toEqual([]);
    expect(prepared.notes.join(" ")).toContain("no class times were inferred");

    const titleMatched = prepareCurriculumPlannerRows({
      document,
      requestText: "Plan my first semester",
      completedCourseIds: [],
      passedCourses: [{ courseId: "999.999", title: "Analysis I" }],
      offerings: [{ courseId: "311.200", title: "Analysis I", groups: [] }],
      registeredCourseIds: [],
    });
    expect(titleMatched.completedCourseIds).toContain("311.200");
    expect(titleMatched.matchedPassedCourseIds).toContain("999.999");
    expect(titleMatched.courses.map((course) => course.courseId)).toEqual(["311.201"]);

    const prerequisiteMatched = prepareCurriculumPlannerRows({
      document,
      requestText: "Plan my first semester",
      completedCourseIds: ["311.100"],
      offerings: [{ courseId: "311.200", title: "Analysis I", groups: [] }, { courseId: "311.201", title: "Robotics Lab", groups: [] }],
      registeredCourseIds: [],
    });
    expect(prerequisiteMatched.courses.find((course) => course.courseId === "311.200")).toMatchObject({ prerequisiteCourseIds: ["311.100"], prerequisiteStatus: "met" });
  });

  it("answers every supplied programme semester from the manually verified appendix data", async () => {
    const projectRoot = process.cwd();
    const manifest = await loadCurriculumManifest(projectRoot);
    for (const [programme, studyStartYear] of [["Robotics & AI", 2024], ["IBEC", 2024], ["DMC²", 2025]] as const) {
      for (let semester = 1; semester <= 6; semester++) {
        const answer = await answerCurriculumQuestion({ projectRoot, manifest, question: `What courses are recommended for semester ${semester}?`, programme, studyStartYear });
        expect(answer?.answer, `${programme}, semester ${semester}`).toContain("Source:");
        expect(answer?.answer).not.toContain("Relevant local curriculum excerpts");
      }
    }

    const roboticsFirst = await answerCurriculumQuestion({ projectRoot, manifest, question: "What should I take in my first semester?", programme: "Robotics and Artificial Intelligence", studyStartYear: 2024 });
    expect(roboticsFirst?.answer).toContain("Introduction to the Robotics and Artificial Intelligence Program (StEOP)");
    expect(roboticsFirst?.answer).toContain("Official appendix total: 30 ECTS");
    expect(roboticsFirst?.answer).toContain("recommended plan page 13");
    expect(roboticsFirst?.answer).toContain("flagged rather than silently corrected");

    const ibecSecond = await answerCurriculumQuestion({ projectRoot, manifest, question: "What courses should I take in semester two?", programme: "International Business and Economics", studyStartYear: 2025 });
    expect(ibecSecond?.answer).toContain("Introduction to Sociology (VO/VI, 4 ECTS)");
    expect(ibecSecond?.answer).toContain("not an exact LV list for this individual semester");
    expect(ibecSecond?.answer).toContain("recommendation page 17");
    expect(ibecSecond?.answer).not.toContain("Mandatory rows placed exactly");

    const dmccSecond = await answerCurriculumQuestion({ projectRoot, manifest, question: "What courses should I take in semester two?", programme: "Digital Media, Culture, and Communication", studyStartYear: 2025 });
    expect(dmccSecond?.answer).toContain("Digital Media & Communication Practice II");
    expect(dmccSecond?.answer).toContain("Mandatory rows placed exactly in this semester sum locally to 28 ECTS");
    expect(dmccSecond?.answer).toContain("recommended plan page 24");
  });

  it("reuses unchanged local PDF extractions in the dedicated indexer", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "campus-curricula-index-"));
    tempRoots.push(projectRoot);
    const sourceDir = join(projectRoot, "knowledge", "curricula");
    await mkdir(sourceDir, { recursive: true });
    const pdf = sampleCurriculumPdf("International Business and Economics curriculum");
    await writeFile(join(sourceDir, "ibec.pdf"), pdf);
    const first = await buildCurriculumIndex(projectRoot);
    expect(first.changed).toBe(true);
    expect(first.processed).toBe(1);
    expect(first.manifest.documents[0]?.programmeKey).toBe("ibec");
    expect(first.manifest.documents[0]?.pageCount).toBe(1);
    expect(first.manifest.documents[0]?.error).toBeUndefined();
    const before = await readFile(join(projectRoot, "knowledge", "curricula-index.json"), "utf8");
    const second = await buildCurriculumIndex(projectRoot);
    const after = await readFile(join(projectRoot, "knowledge", "curricula-index.json"), "utf8");
    expect(second.changed).toBe(false);
    expect(second.reused).toBe(1);
    expect(after).toBe(before);
  });
});
