import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { extractPdfPages, type ExtractedPdfPage } from "./pdf.js";
import { normalizeProgrammeText, recognizeProgramme, type ProgrammeKey } from "./programmes.js";

export type RequirementKind = "mandatory" | "elective" | "optional" | "unknown";
export type CurriculumCourseCandidate = {
  courseId?: string;
  title: string;
  courseType?: string;
  ects?: number;
  semester?: number;
  requirementKind: RequirementKind;
  track?: "major" | "minor";
  prerequisiteText?: string;
  prerequisiteCourseIds?: string[];
  page: number;
  section: "appendix" | "recommended-study-plan" | "requirements" | "prerequisites" | "other";
  sourceExcerpt: string;
  reviewRequired: true;
};

export type IndexedCurriculumPage = {
  page: number;
  section: CurriculumCourseCandidate["section"];
  text: string;
  tableRows: string[][];
};

export type IndexedCurriculum = {
  schemaVersion: 1;
  id: string;
  source: { filename: string; relativePath: string; sha256: string; pages: number; officialUrl?: string };
  programmeKey?: ProgrammeKey;
  programmeName?: string;
  programmeCode?: string;
  curriculumVersion?: string;
  effectiveDate?: string;
  validFromYear?: number;
  validToYear?: number;
  degreeEcts?: number;
  hasMajorMinorStructure: boolean;
  transitionalProvisionPages: number[];
  pages: IndexedCurriculumPage[];
  courses: CurriculumCourseCandidate[];
  warnings: string[];
};

export type CurriculumManifestEntry = {
  id: string;
  indexFile: string;
  filename: string;
  relativePath: string;
  sha256: string;
  metadataHash: string;
  parserVersion?: number;
  pageCount: number;
  programmeKey?: ProgrammeKey;
  programmeName?: string;
  programmeCode?: string;
  curriculumVersion?: string;
  effectiveDate?: string;
  validFromYear?: number;
  validToYear?: number;
  degreeEcts?: number;
  transitionalProvisionPages?: number[];
  officialUrl?: string;
  error?: string;
};

export type CurriculumManifest = { schemaVersion: 1; generatedAt: string; documents: CurriculumManifestEntry[] };

type SidecarMetadata = {
  programme?: string;
  programmeCode?: string;
  curriculumVersion?: string;
  effectiveDate?: string;
  validFromYear?: number;
  validToYear?: number;
  degreeEcts?: number;
  officialUrl?: string;
};

const courseTypeGroupPattern = /\b(?:VO|VI|KS|UE|TU|SE|PS|VU|VK|EX|PR|PV|KO|KU|PT|RE)(?:\s*(?:\/|\+)\s*(?:VO|VI|KS|UE|TU|SE|PS|VU|VK|EX|PR|PV|KO|KU|PT|RE))*\b/i;
const curriculumPositionPattern = /\b(\d{1,2}\.\d{1,2}[a-z]?)\s*(.*)/i;
const curriculumParserVersion = 7;
const ectsPattern = /(?:^|\s)(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:ECTS(?:[- ]Punkte)?|ECTS credits|Credits)\b/i;
const prerequisitePattern = /(?:zugangs)?voraussetzung(?:en)?|prerequisites?|admission requirements?|entry requirements?/i;

function courseCandidateKey(candidate: CurriculumCourseCandidate): string {
  return [candidate.courseId || "", normalizeProgrammeText(candidate.title), candidate.courseType || "", candidate.ects ?? "", candidate.semester ?? "", candidate.track || "", candidate.requirementKind].join("|");
}

function contextAtCoursePosition(text: string, position: string, fallbackRequirement: RequirementKind, fallbackTrack?: "major" | "minor"): { requirementKind: RequirementKind; track?: "major" | "minor" } {
  let requirement = fallbackRequirement;
  let track = fallbackTrack;
  const marker = new RegExp(`\\b${position.replace(".", "\\.")}\\b`);
  for (const line of text.split(/\r?\n/)) {
    const normalized = normalizeProgrammeText(line);
    const lineRequirement = requirementKind(line);
    if (lineRequirement !== "unknown") requirement = lineRequirement;
    if (/\bmajor\b/.test(normalized) && !/\bminor\b/.test(normalized)) track = "major";
    if (/\bminor\b/.test(normalized) && !/\bmajor\b/.test(normalized)) track = "minor";
    if (marker.test(line)) return { requirementKind: requirement, ...(track ? { track } : {}) };
  }
  return { requirementKind: fallbackRequirement, ...(fallbackTrack ? { track: fallbackTrack } : {}) };
}

function classifyPage(text: string): IndexedCurriculumPage["section"] {
  if (/anhang|appendix/i.test(text)) return "appendix";
  if (/empfohlener studienverlauf|empfohlener studienplan|recommended study plan|study plan by semester|recommended curriculum/i.test(text)) return "recommended-study-plan";
  if (prerequisitePattern.test(text)) return "prerequisites";
  if (/pflichtfach|pflichtveranstaltung|mandatory course|compulsory course|wahlpflicht|elective course|curriculum structure|studienaufbau/i.test(text)) return "requirements";
  return "other";
}

function requirementKind(line: string): RequirementKind {
  const value = normalizeProgrammeText(line);
  if (/\b(wahlpflicht(?:fach(?:er|e)?|veranstaltung(?:en)?)?|wahlfach(?:er|e)?|elective|choice of)\b/.test(value)) return "elective";
  if (/\b(pflicht(?:fach(?:er|e)?|veranstaltung(?:en)?)?|mandatory|compulsory|required course)\b/.test(value)) return "mandatory";
  if (/\b(optional|wahlfach)\b/.test(value)) return "optional";
  return "unknown";
}

function parseSemester(text: string): number | undefined {
  const patterns = [
    /\b([1-9])\.?\s*(?:semester|sem\.)\b/i,
    /\b(?:semester|sem\.)\s*([1-9])\b/i,
    /\b([1-9])(?:st|nd|rd|th)\s+semester\b/i,
    /\b(?:semester|sem\.)\s*(?:no\.?\s*)?([1-9])\b/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) return Number(match[1]);
  }
  return undefined;
}

function candidateFromLine(line: string, page: number, section: IndexedCurriculumPage["section"], currentSemester?: number): CurriculumCourseCandidate | undefined {
  const ectsMatch = ectsPattern.exec(line);
  const typeMatch = courseTypeGroupPattern.exec(line);
  const idMatch = /\b(\d{3}\.\d{3})\b/.exec(line);
  const positionMatch = curriculumPositionPattern.exec(line);
  if (!ectsMatch || (!typeMatch && !idMatch) || (!idMatch && !positionMatch)) return undefined;
  const courseId = idMatch?.[1];
  const courseType = typeMatch?.[0]?.replace(/\s+/g, "").toUpperCase();
  let title = line
    .replace(/^Page\s+\d+:?/i, "")
    .replace(/\b(?:course\s+name|course\s+title|title|bezeichnung|lehrveranstaltung|veranstaltung|lv-art|course\s+type|type|ects|ects-punkte|semester|studiensemester|lv-nr|lva-nr|course-id|kennzahl|requirement|classification)\s*:\s*/gi, " ")
    .replace(/\|/g, " ")
    .replace(courseId || "", " ")
    .replace(curriculumPositionPattern, "$2")
    .replace(courseTypeGroupPattern, " ")
    .replace(ectsMatch[0], " ")
    .replace(/\b[1-9]\.?\s*(?:semester|sem\.)\b/ig, " ")
    .replace(/[|;·•]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  title = title.replace(/\b(?:mandatory requirement|elective requirement|mandatory|compulsory|elective|optional|wahlpflichtfach|pflichtfach)\b/gi, " ").replace(/\s+/g, " ").trim();
  if (title.length < 3 || /^(?:ECTS|credits?|semester|pflicht|wahlpflicht|total|sum|degree requirements?|studienumfang)$/i.test(title)) return undefined;
  const explicitSemester = parseSemester(line);
  const normalized = normalizeProgrammeText(line);
  const track = /\bmajor\b/.test(normalized) && !/\bminor\b/.test(normalized) ? "major" : /\bminor\b/.test(normalized) && !/\bmajor\b/.test(normalized) ? "minor" : undefined;
  const prerequisiteText = prerequisitePattern.test(line) ? line.slice(0, 500) : undefined;
  const prerequisiteCourseIds = prerequisiteText ? [...new Set([...prerequisiteText.matchAll(/\b\d{3}\.\d{3}\b/g)].map((item) => item[0]))].filter((id) => id !== courseId).slice(0, 20) : [];
  return {
    ...(courseId ? { courseId } : {}),
    title,
    ...(courseType ? { courseType } : {}),
    ects: Number(ectsMatch[1]!.replace(",", ".")),
    ...(explicitSemester || currentSemester ? { semester: explicitSemester || currentSemester } : {}),
    requirementKind: requirementKind(line),
    ...(track ? { track } : {}),
    ...(prerequisiteText ? { prerequisiteText } : {}),
    ...(prerequisiteCourseIds.length ? { prerequisiteCourseIds } : {}),
    page,
    section,
    sourceExcerpt: line.slice(0, 600),
    reviewRequired: true,
  };
}

function parseEctsValue(value: string): number | undefined {
  const match = /^\s*(\d{1,2}(?:[.,]\d{1,2})?(?:\s*\+\s*\d{1,2}(?:[.,]\d{1,2})?)*)\s*$/.exec(value);
  if (!match?.[1]) return undefined;
  const values = match[1].split(/\s*\+\s*/).map((part) => Number(part.replace(",", ".")));
  if (!values.length || values.some((part) => !Number.isFinite(part))) return undefined;
  return values.reduce((sum, part) => sum + part, 0);
}

function parseTrailingEctsValue(value: string): number | undefined {
  const exact = parseEctsValue(value);
  if (exact !== undefined) return exact;
  const composite = /(\d{1,2}(?:[.,]\d{1,2})?(?:\s*\+\s*\d{1,2}(?:[.,]\d{1,2})?)+)\s*$/.exec(value);
  if (composite?.[1]) return parseEctsValue(composite[1]);
  const simple = /(?:^|\s)(\d{1,2}(?:[.,]\d{1,2})?)\s*$/.exec(value);
  return simple?.[1] ? parseEctsValue(simple[1]) : undefined;
}

function cleanCourseTitleCell(value: string): string {
  let cleaned = value.replace(curriculumPositionPattern, "$2").replace(/\b\d{3}\.\d{3}\b/g, " ");
  const typeMatch = courseTypeGroupPattern.exec(cleaned);
  if (typeMatch) {
    const beforeType = cleaned.slice(0, typeMatch.index);
    const afterType = cleaned.slice(typeMatch.index + typeMatch[0].length).replace(/\b\d{1,2}(?:[.,]\d{1,2})?\b(?:\s*\+\s*\d{1,2}(?:[.,]\d{1,2})?\b)*/g, " ");
    cleaned = `${beforeType} ${afterType}`;
  }
  return cleaned
    .replace(/[|;·•]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function candidateFromTableRow(
  row: string[],
  headers: string[],
  page: number,
  section: IndexedCurriculumPage["section"],
  currentSemester?: number,
  currentTrack?: "major" | "minor",
  currentRequirement: RequirementKind = "unknown",
): CurriculumCourseCandidate | undefined {
  if (row.length < 2 || isTableHeader(row)) return undefined;
  const source = row.join(" | ").trim();
  const ectsHeaderIndex = headers.findIndex((header) => /ects|credits/i.test(header));
  let ects: number | undefined;
  let ectsCellIndex = -1;
  if (ectsHeaderIndex >= 0 && row[ectsHeaderIndex]) {
    ects = parseEctsValue(row[ectsHeaderIndex]!);
    if (ects !== undefined) ectsCellIndex = ectsHeaderIndex;
  }
  if (ects === undefined) {
    for (let index = row.length - 1; index >= 0; index--) {
      const value = parseEctsValue(row[index]!);
      if (value !== undefined) { ects = value; ectsCellIndex = index; break; }
    }
  }
  if (ects === undefined) {
    for (let index = row.length - 1; index >= 0; index--) {
      const value = parseTrailingEctsValue(row[index]!);
      if (value !== undefined) { ects = value; ectsCellIndex = index; break; }
    }
  }
  if (ects === undefined) return undefined;

  const courseIdMatch = /\b(\d{3}\.\d{3})\b/.exec(source);
  const positionIndex = row.findIndex((cell) => curriculumPositionPattern.test(cell));
  const positionMatch = positionIndex >= 0 ? curriculumPositionPattern.exec(row[positionIndex]!) : undefined;
  const typeMatch = courseTypeGroupPattern.exec(source);
  const courseType = typeMatch?.[0]?.replace(/\s+/g, "").toUpperCase();
  const titleHeaderIndex = headers.findIndex((header) => /(bezeichnung|lehrveranstaltung|course|title|name)/i.test(header));
  const hasCourseTypeHeader = headers.some((header) => /lv-art|course\s*type|\btype\b/i.test(header));
  if (!courseIdMatch && !positionMatch && !(typeMatch && titleHeaderIndex >= 0 && row.length === headers.length)) return undefined;
  if (!courseIdMatch && positionMatch && !typeMatch && !hasCourseTypeHeader) return undefined;

  let titleParts: string[] = [];
  if (positionIndex >= 0 && positionMatch) {
    const first = cleanCourseTitleCell(positionMatch[0]);
    if (first) titleParts.push(first);
    for (let index = positionIndex + 1; index < row.length; index++) {
      if (index === ectsCellIndex) continue;
      const cell = row[index]!.trim();
      if (!cell || parseEctsValue(cell) !== undefined) continue;
      const cleaned = cleanCourseTitleCell(cell);
      if (cleaned) titleParts.push(cleaned);
    }
  } else if (courseIdMatch) {
    const courseIdIndex = row.findIndex((cell) => cell.includes(courseIdMatch[1]!));
    for (let index = Math.max(courseIdIndex, 0); index < row.length; index++) {
      if (index === ectsCellIndex) continue;
      const cleaned = cleanCourseTitleCell(row[index]!);
      if (cleaned) titleParts.push(cleaned);
    }
  } else {
    if (titleHeaderIndex >= 0 && row.length === headers.length) {
      const cleaned = cleanCourseTitleCell(row[titleHeaderIndex]!);
      if (cleaned) titleParts.push(cleaned);
    }
  }
  const title = titleParts.join(" ").replace(/\s+/g, " ").trim();
  if (title.length < 3 || /^(?:ects|credits?|semester|pflicht|wahlpflicht|total|sum|degree requirements?|studienumfang)$/i.test(title)) return undefined;

  const normalized = normalizeProgrammeText(source);
  const track = /\bmajor\b/.test(normalized) && !/\bminor\b/.test(normalized) ? "major" : /\bminor\b/.test(normalized) && !/\bmajor\b/.test(normalized) ? "minor" : currentTrack;
  const prerequisiteText = prerequisitePattern.test(source) ? source.slice(0, 500) : undefined;
  const prerequisiteCourseIds = prerequisiteText ? [...new Set([...prerequisiteText.matchAll(/\b\d{3}\.\d{3}\b/g)].map((item) => item[0]))].filter((id) => id !== courseIdMatch?.[1]).slice(0, 20) : [];
  const explicitSemester = parseSemester(source);
  const requirementHeaderIndex = headers.findIndex((header) => /mandatory|compulsory|pflicht|elective|wahl|requirement|optional/i.test(header));
  const columnKind = requirementHeaderIndex >= 0 ? requirementKind(row[requirementHeaderIndex] || "") : "unknown";
  const kind = requirementKind(source);
  return {
    ...(courseIdMatch?.[1] ? { courseId: courseIdMatch[1] } : {}),
    title,
    ...(courseType ? { courseType } : {}),
    ects,
    ...(explicitSemester || currentSemester ? { semester: explicitSemester || currentSemester } : {}),
    requirementKind: kind !== "unknown" ? kind : columnKind !== "unknown" ? columnKind : currentRequirement,
    ...(track ? { track } : {}),
    ...(prerequisiteText ? { prerequisiteText } : {}),
    ...(prerequisiteCourseIds.length ? { prerequisiteCourseIds } : {}),
    page,
    section,
    sourceExcerpt: source.slice(0, 600),
    reviewRequired: true,
  };
}

function expandTruncatedCourseTitles(courses: CurriculumCourseCandidate[], pages: IndexedCurriculumPage[]): void {
  for (const course of courses) {
    if (!/[-–]$|\b(?:and|or|of|in|with|digital|based|to|for|online)$/i.test(course.title)) continue;
    const position = curriculumPositionPattern.exec(course.sourceExcerpt)?.[1];
    if (!position) continue;
    const page = pages.find((candidate) => candidate.page === course.page);
    if (!page) continue;
    const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const marker = new RegExp(`\\b${position.replace(".", "\\.")}\\b`);
    const start = lines.findIndex((line) => marker.test(line));
    if (start < 0) continue;
    const fragments = [lines[start]!];
    for (let index = start + 1; index < Math.min(lines.length, start + 4); index++) {
      const line = lines[index]!;
      if (/^(?:summe|total|§|semester\s+[1-9])/i.test(line) || /\b\d{1,2}\.\d{1,2}\b/.test(line)) break;
      fragments.push(line);
    }
    const expanded = cleanCourseTitleCell(fragments.join(" "));
    const current = normalizeProgrammeText(course.title.replace(/[-–]$/, ""));
    if (expanded.length > course.title.length && normalizeProgrammeText(expanded).startsWith(current)) course.title = expanded;
  }
}

function isTableHeader(row: string[]): boolean {
  const text = normalizeProgrammeText(row.join(" "));
  return /ects|credits/.test(text) && /(bezeichnung|lehrveranstaltung|course|title|name)/.test(text);
}

function extractProgrammeCode(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    if (!/(studienkennzahl|\bkennzahl\b|programme code|curriculum code|degree code)/i.test(line)) continue;
    const code = /\b(UL\s+)?(\d{2,3}\s?\d{2,3}(?:\s?[A-Z])?)\b/i.exec(line);
    if (code) return `${code[1] ? "UL " : ""}${code[2]!.replace(/\s+/g, " ").trim()}`;
  }
  return undefined;
}

function extractVersion(text: string, filename: string): string | undefined {
  const firstPages = text.slice(0, 8_000);
  const match = /\b(?:version|fassung|stand)\s*(?:nr\.?|no\.?|:|-)?\s*\(?((?:19|20)\d{2}(?:\s*[/-]\s*(?:19|20)?\d{2}|\s*[WS])?|\d{2}[WS]\.\d+|[A-Z]?\d{1,2}(?:\.\d+){1,2})\)?/i.exec(firstPages);
  if (match?.[1]) return match[1].replace(/\s+/g, "").trim();
  const filenameYear = /(?<!\d)((?:19|20)\d{2})(?:[-_](?:19|20)?\d{2}|[WS])?(?!\d)/i.exec(filename);
  return filenameYear?.[0]?.replace(/[_]/g, "-");
}

function parseCurriculumDate(text: string): string | undefined {
  const candidates: Array<{ index: number; value: string }> = [];
  const isoDate = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (isoDate?.[1]) candidates.push({ index: isoDate.index, value: `${isoDate[1]}-${isoDate[2]}-${isoDate[3]}` });
  const numericDate = /\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/.exec(text);
  if (numericDate?.[1]) candidates.push({ index: numericDate.index, value: `${numericDate[3]}-${numericDate[2]!.padStart(2, "0")}-${numericDate[1]!.padStart(2, "0")}` });
  const namedDate = /\b(\d{1,2})\.?\s*(Januar|Februar|März|Maerz|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|January|February|March|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i.exec(text);
  const months: Record<string, string> = {
    januar: "01", january: "01", februar: "02", february: "02", märz: "03", maerz: "03", march: "03",
    april: "04", mai: "05", may: "05", juni: "06", june: "06", juli: "07", july: "07", august: "08",
    september: "09", oktober: "10", october: "10", november: "11", dezember: "12", december: "12",
  };
  if (namedDate?.[2]) {
    const month = months[namedDate[2].toLocaleLowerCase()];
    if (month) candidates.push({ index: namedDate.index, value: `${namedDate[3]}-${month}-${namedDate[1]!.padStart(2, "0")}` });
  }
  return candidates.sort((a, b) => a.index - b.index)[0]?.value;
}

function extractEffectiveDate(text: string): string | undefined {
  const head = text.slice(0, 8_000);
  const effectiveMarker = /datum\s+des\s+in[- ]?kraft[- ]?tretens|effective\s+date|effective\s+from|valid\s+from|(?:gültig|gueltig|in\s+kraft)\s+ab/i.exec(head);
  if (effectiveMarker) {
    const context = head.slice(effectiveMarker.index, effectiveMarker.index + 400);
    const date = parseCurriculumDate(context);
    if (date) return date;
    const semester = /\b(WS|SS|winter semester|summer semester|wintersemester|sommersemester)\s*(20\d{2})/i.exec(context);
    if (semester) return `${semester[2]}-${/^(?:WS|winter)/i.test(semester[1]!) ? "10" : "03"}-01`;
  }
  const fallback = /(?:gültig|gueltig|effective|valid)\s+ab\s+([^\n]+)/i.exec(head);
  return fallback?.[1] ? parseCurriculumDate(fallback[1]) : undefined;
}

function extractDegreeEcts(text: string): number | undefined {
  const normalized = text.slice(0, 20_000).replace(/\s+/g, " ");
  const overallScope = /(?:umfang des bachelorstudiums|extent of the bachelor(?:'s)? (?:programme|program|degree)|bachelor(?:'s)? degree (?:comprises|requires|has))[^.]{0,500}?\b(\d{3})\b/i.exec(normalized);
  if (overallScope?.[1]) return Number(overallScope[1]);
  const match = /\b(\d{3})\s*(?:European Credit Transfer System[- ]Anrechnungspunkte\s*)?\(?ECTS(?:[- ]AP)?\)?\b/i.exec(normalized);
  return match?.[1] ? Number(match[1]) : undefined;
}

function extractAmendmentNotice(text: string): string | undefined {
  const firstPages = text.slice(0, 8_000);
  const amendment = /[^\n]*(?:änderung|amendment)[^\n]*(?:gültig|gueltig|effective|valid)\s+ab[^\n]*/i.exec(firstPages);
  if (!amendment?.[0]) return undefined;
  const effectiveMarker = /(?:gültig|gueltig|effective|valid)\s+ab/i.exec(amendment[0]);
  const date = effectiveMarker ? parseCurriculumDate(amendment[0].slice(effectiveMarker.index + effectiveMarker[0].length)) : undefined;
  return date ? `The PDF lists an amendment effective ${date}; verify the amendment and any transition rules for the student's cohort.` : "The PDF lists an amendment with a separate effective date; verify it and any transition rules for the student's cohort.";
}

function parseDateYear(value?: string): number | undefined {
  const year = value ? /^(20\d{2})/.exec(value)?.[1] : undefined;
  return year ? Number(year) : undefined;
}

function safeOfficialUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !(url.hostname === "aau.at" || url.hostname.endsWith(".aau.at"))) return undefined;
    return url.href;
  } catch { return undefined; }
}

export function analyzeCurriculumDocument(input: {
  filename: string;
  relativePath: string;
  sha256: string;
  pages: ExtractedPdfPage[];
  metadata?: SidecarMetadata;
}): IndexedCurriculum {
  const flatText = input.pages.map((page) => page.text).join("\n");
  const filenameMatch = recognizeProgramme(input.filename);
  const documentMatch = recognizeProgramme(flatText.slice(0, 80_000));
  const metadataMatch = input.metadata?.programme ? recognizeProgramme(input.metadata.programme) : undefined;
  const programme = metadataMatch || filenameMatch || documentMatch;
  const appendixStart = input.pages.findIndex((page) => page.text.split(/\r?\n/).slice(0, 6).some((line) => line.trim().length < 180 && /^(?:anhang|appendix)(?:\s+[a-z0-9.-]+)?\s*[:–-]?$/i.test(line.trim())));
  const allPages: IndexedCurriculumPage[] = input.pages.map((page, index) => {
    const classified = classifyPage(page.text);
    return { page: page.page, section: appendixStart >= 0 && index >= appendixStart && classified === "other" ? "appendix" : classified, text: page.text.slice(0, 12_000), tableRows: page.tableRows.slice(0, 250).map((row) => row.slice(0, 20).map((cell) => cell.slice(0, 600))) };
  });
  const courses: CurriculumCourseCandidate[] = [];
  const seen = new Set<string>();
  let carriedTableHeaders: string[] = [];
  let carriedTableRequirement: RequirementKind = "unknown";
  for (const page of allPages) {
    let currentSemester: number | undefined;
    let currentTrack: "major" | "minor" | undefined;
    let currentRequirement: RequirementKind = "unknown";
    let tableTrack: "major" | "minor" | undefined;
    let tableRequirement: RequirementKind = "unknown";
    let previousCourseOnPage: CurriculumCourseCandidate | undefined;
    const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (const line of lines) {
      const headingSemester = parseSemester(line);
      if (headingSemester && (line.length < 100 || /semester|sem\./i.test(line))) currentSemester = headingSemester;
      const normalizedLine = normalizeProgrammeText(line);
      if (line.length < 120 && /\bmajor\b/.test(normalizedLine) && !/\bminor\b/.test(normalizedLine)) currentTrack = "major";
      if (line.length < 120 && /\bminor\b/.test(normalizedLine) && !/\bmajor\b/.test(normalizedLine)) currentTrack = "minor";
      const headingRequirement = requirementKind(line);
      if (line.length < 140 && headingRequirement !== "unknown") currentRequirement = headingRequirement;
      const sources = [line];
      for (const source of sources) {
        const candidate = candidateFromLine(source, page.page, page.section, currentSemester);
        if (!candidate) continue;
        const position = curriculumPositionPattern.exec(candidate.sourceExcerpt)?.[1];
        if (position && page.section !== "appendix") {
          const context = contextAtCoursePosition(page.text, position, candidate.requirementKind, candidate.track);
          candidate.requirementKind = context.requirementKind;
          if (context.track) candidate.track = context.track;
        }
        if (!candidate.track && currentTrack) candidate.track = currentTrack;
        if (candidate.requirementKind === "unknown" && currentRequirement !== "unknown") candidate.requirementKind = currentRequirement;
        const key = courseCandidateKey(candidate);
        if (seen.has(key)) continue;
        seen.add(key);
        courses.push(candidate);
      }
    }
    tableTrack = currentTrack;
    tableRequirement = page.section === "appendix" ? "unknown" : carriedTableRequirement;
    for (const line of lines) {
      const lineKind = requirementKind(line);
      if (lineKind !== "unknown") tableRequirement = lineKind;
      if (curriculumPositionPattern.test(line) || /\b\d{3}\.\d{3}\b/.test(line)) break;
    }
    for (const row of page.tableRows) {
      const rowText = row.join(" ");
      const rowKind = requirementKind(rowText);
      if (rowKind !== "unknown") tableRequirement = rowKind;
      const normalizedRow = normalizeProgrammeText(rowText);
      if (/^gebunden(?:e|en|es)?\b|^wahlfach(?:er|e)?\b/.test(normalizeProgrammeText(row[0] || ""))) tableRequirement = "elective";
      if (/\bmajor\b/.test(normalizedRow) && !/\bminor\b/.test(normalizedRow)) tableTrack = "major";
      if (/\bminor\b/.test(normalizedRow) && !/\bmajor\b/.test(normalizedRow)) tableTrack = "minor";
      if (row.some((cell) => /ects|credits/i.test(cell)) && !/\b\d{1,2}\.\d{1,2}\b/.test(rowText)) {
        carriedTableHeaders = row;
        continue;
      }
      const candidate = candidateFromTableRow(row, carriedTableHeaders, page.page, page.section, currentSemester, tableTrack, tableRequirement);
      if (!candidate) {
        const previousTitle = previousCourseOnPage?.title || "";
        const endsMidPhrase = previousTitle.endsWith("-") || /\b(?:and|or|of|in|with|digital|based|to|for|online)$/i.test(previousTitle);
        const isSummaryOrSection = /^(?:summe|total|§|semester\s+[1-9])/i.test(rowText.trim());
        const continuation = !isSummaryOrSection ? row.find((cell) => /^[a-zäöüß][a-zäöüß-]{1,}/.test(cell.trim())) : undefined;
        const continuationText = continuation || (!isSummaryOrSection && endsMidPhrase ? [...row].reverse().find((cell) => /[A-Za-zÄÖÜäöüß]{3,}/.test(cell.trim())) : undefined);
        if (previousCourseOnPage && endsMidPhrase && continuationText) {
          const separator = previousTitle.endsWith("-") ? "" : " ";
          previousCourseOnPage.title = `${previousTitle.replace(/-$/, "")}${separator}${continuationText.trim()}`;
          previousCourseOnPage.sourceExcerpt = `${previousCourseOnPage.sourceExcerpt} | ${continuationText.trim()}`.slice(0, 600);
        }
        continue;
      }
      const position = curriculumPositionPattern.exec(candidate.sourceExcerpt)?.[1];
      if (position && page.section !== "appendix") {
        const context = contextAtCoursePosition(page.text, position, candidate.requirementKind, candidate.track);
        candidate.requirementKind = context.requirementKind;
        if (context.track) candidate.track = context.track;
      }
      if (!candidate.track && currentTrack) candidate.track = currentTrack;
      const key = courseCandidateKey(candidate);
      if (seen.has(key)) continue;
      seen.add(key);
      courses.push(candidate);
      previousCourseOnPage = candidate;
    }
    carriedTableRequirement = tableRequirement;
  }
  expandTruncatedCourseTitles(courses, allPages);
  for (const course of courses) {
    if (course.requirementKind !== "unknown") continue;
    const matches = courses.filter((candidate) => normalizeProgrammeText(candidate.title) === normalizeProgrammeText(course.title) && candidate.requirementKind !== "unknown");
    const kinds = new Set(matches.map((candidate) => candidate.requirementKind));
    if (kinds.size === 1) course.requirementKind = matches[0]!.requirementKind;
    const tracks = new Set(matches.map((candidate) => candidate.track).filter((track): track is "major" | "minor" => Boolean(track)));
    if (!course.track && tracks.size === 1) course.track = [...tracks][0];
  }
  for (const course of courses) {
    if (course.prerequisiteText) continue;
    const page = allPages.find((item) => item.page === course.page);
    const name = normalizeProgrammeText(`${course.courseId || ""} ${course.title}`);
    const match = page?.text.split(/\r?\n/).find((line) => prerequisitePattern.test(line) && (normalizeProgrammeText(line).includes(name) || course.courseId && line.includes(course.courseId)));
    if (match) {
      course.prerequisiteText = match.slice(0, 500);
      const ids = [...match.matchAll(/\b\d{3}\.\d{3}\b/g)].map((item) => item[0]);
      if (ids.length) course.prerequisiteCourseIds = [...new Set(ids)].filter((id) => id !== course.courseId).slice(0, 20);
    }
  }

  const fullText = input.pages.map((page) => page.text).join("\n");
  const metadataVersion = input.metadata?.curriculumVersion?.trim();
  const effectiveDate = input.metadata?.effectiveDate || extractEffectiveDate(fullText);
  const version = metadataVersion || extractVersion(fullText, input.filename);
  const degreeEcts = input.metadata?.degreeEcts || extractDegreeEcts(fullText);
  const code = input.metadata?.programmeCode || extractProgrammeCode(fullText);
  const transitionalProvisionPages = allPages.filter((page) => /übergangsbestimmungen|uebergangsbestimmungen|transitional provisions|transition rules|equivalency rules/i.test(page.text)).map((page) => page.page);
  const amendmentNotice = extractAmendmentNotice(fullText);
  const relativePath = input.relativePath.replace(/\\/g, "/");
  const documentId = createHash("sha256").update(`${relativePath}\0${input.sha256}`).digest("hex").slice(0, 20);
  const warnings = [
    "Course and requirement rows are locally extracted candidates. Verify table reading and the applicable curriculum before treating them as binding requirements.",
    "Scanned pages are not OCR processed.",
  ];
  if (!programme) warnings.push("Programme was not recognized from the filename or PDF text; add a sidecar metadata file beside the PDF.");
  if (!version) warnings.push("Curriculum version was not recognized; add it to the PDF sidecar metadata.");
  if (!effectiveDate) warnings.push("Effective date was not recognized; applicability to a student cohort remains uncertain.");
  if (!courses.length) warnings.push("No course rows were confidently extracted. The relevant pages remain indexed for cited reference answers.");
  if (transitionalProvisionPages.length) warnings.push("Transitional provisions were detected; check them before choosing requirements for a student cohort.");
  if (amendmentNotice) warnings.push(amendmentNotice);
  const officialUrl = safeOfficialUrl(input.metadata?.officialUrl);
  return {
    schemaVersion: 1,
    id: documentId,
    source: { filename: input.filename, relativePath, sha256: input.sha256, pages: input.pages.length, ...(officialUrl ? { officialUrl } : {}) },
    ...(programme ? { programmeKey: programme.key, programmeName: programme.name } : {}),
    ...(code ? { programmeCode: code } : {}),
    ...(version ? { curriculumVersion: version } : {}),
    ...(effectiveDate ? { effectiveDate } : {}),
    ...(input.metadata?.validFromYear ? { validFromYear: input.metadata.validFromYear } : parseDateYear(effectiveDate) ? { validFromYear: parseDateYear(effectiveDate) } : {}),
    ...(input.metadata?.validToYear ? { validToYear: input.metadata.validToYear } : {}),
    ...(degreeEcts ? { degreeEcts } : {}),
    hasMajorMinorStructure: /\bmajor\b/i.test(fullText) && /\bminor\b/i.test(fullText),
    transitionalProvisionPages,
    pages: allPages,
    courses: courses.slice(0, 1200),
    warnings,
  };
}

async function listPdfs(root: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && extname(entry.name).toLocaleLowerCase() === ".pdf") found.push(path);
    }
  }
  await walk(root);
  return found.sort((a, b) => a.localeCompare(b));
}

function normalizedSidecar(value: unknown): SidecarMetadata | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const text = (key: keyof SidecarMetadata) => typeof raw[key] === "string" ? (raw[key] as string).trim() : undefined;
  const number = (key: keyof SidecarMetadata) => typeof raw[key] === "number" && Number.isInteger(raw[key]) ? raw[key] as number : undefined;
  return {
    ...(text("programme") ? { programme: text("programme") } : {}),
    ...(text("programmeCode") ? { programmeCode: text("programmeCode") } : {}),
    ...(text("curriculumVersion") ? { curriculumVersion: text("curriculumVersion") } : {}),
    ...(text("effectiveDate") ? { effectiveDate: text("effectiveDate") } : {}),
    ...(number("validFromYear") ? { validFromYear: number("validFromYear") } : {}),
    ...(number("validToYear") ? { validToYear: number("validToYear") } : {}),
    ...(number("degreeEcts") ? { degreeEcts: number("degreeEcts") } : {}),
    ...(text("officialUrl") ? { officialUrl: text("officialUrl") } : {}),
  };
}

function metadataHash(value: string): string { return createHash("sha256").update(value).digest("hex"); }

function safeOutputPath(outputRoot: string, indexFile: string): string {
  const path = resolve(outputRoot, indexFile);
  const root = resolve(outputRoot) + "/";
  if (!path.replace(/\\/g, "/").startsWith(root.replace(/\\/g, "/"))) throw new Error("Invalid curriculum index path.");
  return path;
}

export async function buildCurriculumIndex(projectRoot: string): Promise<{ manifest: CurriculumManifest; changed: boolean; processed: number; reused: number }> {
  const inputRoot = resolve(projectRoot, "knowledge", "curricula");
  const outputRoot = resolve(projectRoot, "knowledge", "curricula-index");
  const manifestPath = resolve(projectRoot, "knowledge", "curricula-index.json");
  await mkdir(inputRoot, { recursive: true });
  const existing = await readFile(manifestPath, "utf8").then((text) => JSON.parse(text) as CurriculumManifest).catch(() => ({ schemaVersion: 1 as const, generatedAt: "", documents: [] }));
  const previousByPath = new Map(existing.documents.map((entry) => [entry.relativePath, entry]));
  const pdfFiles = await listPdfs(inputRoot);
  const nextEntries: CurriculumManifestEntry[] = [];
  let processed = 0;
  let reused = 0;
  let changed = !existing.generatedAt || pdfFiles.length !== existing.documents.length;
  for (const pdfPath of pdfFiles) {
    const bytes = await readFile(pdfPath);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const rel = relative(inputRoot, pdfPath).replace(/\\/g, "/");
    const sidecarPath = `${pdfPath}.meta.json`;
    const alternateSidecarPath = pdfPath.replace(/\.pdf$/i, ".meta.json");
    const chosenSidecar = await readFile(sidecarPath, "utf8").then((text) => ({ path: sidecarPath, text })).catch(() => readFile(alternateSidecarPath, "utf8").then((text) => ({ path: alternateSidecarPath, text })).catch(() => undefined));
    const metadataSource = chosenSidecar?.text || "";
    const metaHash = metadataHash(metadataSource);
    const previous = previousByPath.get(rel);
    if (previous && previous.sha256 === sha256 && previous.metadataHash === metaHash && previous.parserVersion === curriculumParserVersion) {
      nextEntries.push(previous);
      reused++;
      continue;
    }
    changed = true;
    processed++;
    let metadata: SidecarMetadata | undefined;
    if (metadataSource) {
      try { metadata = normalizedSidecar(JSON.parse(metadataSource)); }
      catch { metadata = undefined; }
    }
    const warnings: string[] = [];
    if (metadataSource && !metadata) warnings.push("Sidecar metadata could not be parsed; PDF text and filename were used.");
    let document: IndexedCurriculum;
    let parseError: string | undefined;
    try {
      const pages = await extractPdfPages(new Uint8Array(bytes));
      document = analyzeCurriculumDocument({ filename: basename(pdfPath), relativePath: rel, sha256, pages, metadata });
      document.warnings.push(...warnings);
    } catch (error) {
      parseError = error instanceof Error ? error.message : "PDF parsing failed.";
      document = analyzeCurriculumDocument({ filename: basename(pdfPath), relativePath: rel, sha256, pages: [], metadata });
      document.warnings.push(parseError, ...warnings);
    }
    const cleanSlug = rel.replace(/\.pdf$/i, "").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "curriculum";
    const documentFile = `docs/${cleanSlug}.${sha256.slice(0, 12)}.json`;
    const documentPath = safeOutputPath(outputRoot, documentFile);
    await mkdir(dirname(documentPath), { recursive: true });
    await writeFile(documentPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
    nextEntries.push({
      id: document.id,
      indexFile: documentFile,
      filename: basename(pdfPath),
      relativePath: rel,
      sha256,
      metadataHash: metaHash,
      parserVersion: curriculumParserVersion,
      pageCount: document.source.pages,
      ...(document.programmeKey ? { programmeKey: document.programmeKey } : {}),
      ...(document.programmeName ? { programmeName: document.programmeName } : {}),
      ...(document.programmeCode ? { programmeCode: document.programmeCode } : {}),
      ...(document.curriculumVersion ? { curriculumVersion: document.curriculumVersion } : {}),
      ...(document.effectiveDate ? { effectiveDate: document.effectiveDate } : {}),
      ...(document.validFromYear ? { validFromYear: document.validFromYear } : {}),
      ...(document.validToYear ? { validToYear: document.validToYear } : {}),
      ...(document.degreeEcts ? { degreeEcts: document.degreeEcts } : {}),
      ...(document.transitionalProvisionPages.length ? { transitionalProvisionPages: document.transitionalProvisionPages } : {}),
      ...(document.source.officialUrl ? { officialUrl: document.source.officialUrl } : {}),
      ...(parseError ? { error: parseError } : {}),
    });
  }
  if (existing.documents.some((entry) => !pdfFiles.some((path) => relative(inputRoot, path).replace(/\\/g, "/") === entry.relativePath))) changed = true;
  if (!changed && existing.schemaVersion === 1) return { manifest: existing, changed: false, processed, reused };
  const manifest: CurriculumManifest = { schemaVersion: 1, generatedAt: new Date().toISOString(), documents: nextEntries };
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { manifest, changed: true, processed, reused };
}

export async function loadCurriculumManifest(projectRoot: string): Promise<CurriculumManifest> {
  return readFile(resolve(projectRoot, "knowledge", "curricula-index.json"), "utf8")
    .then((text) => JSON.parse(text) as CurriculumManifest)
    .catch(() => ({ schemaVersion: 1 as const, generatedAt: "", documents: [] }));
}

export async function loadIndexedCurriculum(projectRoot: string, entry: CurriculumManifestEntry): Promise<IndexedCurriculum | undefined> {
  try {
    const dataPath = safeOutputPath(resolve(projectRoot, "knowledge", "curricula-index"), entry.indexFile);
    const document = JSON.parse(await readFile(dataPath, "utf8")) as IndexedCurriculum;
    return document.id === entry.id ? document : undefined;
  } catch { return undefined; }
}
