import type { ScheduleCourse, Session } from "../../scheduler/src/index.js";

export type CampusTable = { caption?: string; headers?: string[]; rows: string[][] };
export type OfferingExtraction = { courses: ScheduleCourse[]; recognizedRows: number; warnings: string[] };
export type ProgressExtraction = { passedCourseIds: string[]; passedCourses: Array<{ courseId: string; title?: string }>; failedCourseIds: string[]; uncertainCourseIds: string[]; warnings: string[] };

function headerIndex(headers: string[], pattern: RegExp): number {
  return headers.findIndex((header) => pattern.test(header.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()));
}

function parseWeekday(value: string): number | undefined {
  const normalized = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(mo|mon|monday|montag)\b/.test(normalized)) return 0;
  if (/\b(di|tue|tuesday|dienstag)\b/.test(normalized)) return 1;
  if (/\b(mi|wed|wednesday|mittwoch)\b/.test(normalized)) return 2;
  if (/\b(do|thu|thursday|donnerstag)\b/.test(normalized)) return 3;
  if (/\b(fr|fri|friday|freitag)\b/.test(normalized)) return 4;
  if (/\b(sa|sat|saturday|samstag)\b/.test(normalized)) return 5;
  if (/\b(so|sun|sunday|sonntag)\b/.test(normalized)) return 6;
  return undefined;
}

function parseDate(value: string): string | undefined {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(value);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const local = /\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/.exec(value);
  if (local) return `${local[3]}-${local[2]!.padStart(2, "0")}-${local[1]!.padStart(2, "0")}`;
  return undefined;
}

function parseTimes(value: string): [string, string] | undefined {
  const match = /(\d{1,2})[:.](\d{2})\s*(?:-|–|—|bis|to)\s*(\d{1,2})[:.](\d{2})/i.exec(value);
  if (!match) return undefined;
  const start = `${match[1]!.padStart(2, "0")}:${match[2]}`;
  const end = `${match[3]!.padStart(2, "0")}:${match[4]}`;
  return Number(match[1]) <= 23 && Number(match[3]) <= 23 && Number(match[2]) <= 59 && Number(match[4]) <= 59 ? [start, end] : undefined;
}

export function parseOfferingTables(tables: CampusTable[], pageUrl: string, observedAt = new Date().toISOString(), fallbackCourse?: { courseId: string; title: string; courseType?: string; ects: number; courseUrl?: string }): OfferingExtraction {
  const extracted = new Map<string, { course: ScheduleCourse; groups: Map<string, Session[]> }>();
  let recognizedRows = 0;
  const warnings: string[] = [];
  for (const table of tables.slice(0, 16)) {
    const headers = (table.headers ?? []).slice(0, 20);
    if (!headers.length) continue;
    const idColumn = headerIndex(headers, /^(lv[\s-]?nr|lva[\s-]?nr|course[\s-]?id|lv[\s-]?nummer|nummer|id)$/);
    const titleColumn = headerIndex(headers, /(bezeichnung|lehrveranstaltung|veranstaltung|titel|title|name|course\s+name)/);
    const typeColumn = headerIndex(headers, /(lv[\s-]?art|typ|type)/);
    const ectsColumn = headerIndex(headers, /ects|credits?/);
    const groupColumn = headerIndex(headers, /(gruppe|group)/);
    const dayColumn = headerIndex(headers, /(wochentag|weekday|tag)/);
    const timeColumn = headerIndex(headers, /(zeit|uhrzeit|time|beginn.*ende|von.*bis)/);
    const startColumn = headerIndex(headers, /^(von|beginn|start|start time)$/);
    const endColumn = headerIndex(headers, /^(bis|ende|end|end time)$/);
    const dateColumn = headerIndex(headers, /^(datum|date|termine)$/);
    if (idColumn < 0 || titleColumn < 0 || ectsColumn < 0) {
      if (!fallbackCourse || (groupColumn < 0 && dayColumn < 0 && timeColumn < 0 && startColumn < 0)) continue;
      for (const row of (table.rows ?? []).slice(0, 80)) {
        const groupId = groupColumn >= 0 ? row[groupColumn]?.trim() || "detail" : "detail";
        const rowTime = timeColumn >= 0 ? row[timeColumn] || "" : "";
        const times = parseTimes(rowTime || `${row[startColumn] || ""} - ${row[endColumn] || ""}`);
        const day = dayColumn >= 0 ? parseWeekday(row[dayColumn] || "") : parseWeekday(rowTime);
        const dateColumn = headerIndex(headers, /^(datum|date|termine)$/);
        const date = dateColumn >= 0 ? parseDate(row[dateColumn] || "") : parseDate(rowTime);
        if (!times || (day === undefined && !date)) continue;
        recognizedRows++;
        const session: Session = { id: `detail-${fallbackCourse.courseId}-${groupId}-${row.length}`, ...(day !== undefined ? { weekdays: [day] } : {}), ...(date ? { dates: [date] } : {}), start: times[0], end: times[1], source: { url: pageUrl, document: table.caption || "AAU Campus course detail", observedAt, evidence: "Read from the linked course detail page. Confirm the displayed term and group in Campus.", verified: true } };
        const candidate = extracted.get(fallbackCourse.courseId) ?? { course: { courseId: fallbackCourse.courseId, title: fallbackCourse.title, ...(fallbackCourse.courseType ? { courseType: fallbackCourse.courseType } : {}), ...(fallbackCourse.courseUrl ? { courseUrl: fallbackCourse.courseUrl } : {}), ects: fallbackCourse.ects, required: false, registrationEligibility: "unknown" as const, prerequisiteStatus: "unknown" as const, groups: [], source: { url: pageUrl, document: table.caption || "AAU Campus course detail", observedAt, evidence: "Extracted from the linked AAU course detail page; eligibility and curriculum requirements are not inferred.", verified: true } }, groups: new Map<string, Session[]>() };
        candidate.groups.set(groupId, [...(candidate.groups.get(groupId) ?? []), session]);
        extracted.set(fallbackCourse.courseId, candidate);
      }
      continue;
    }
    for (const row of (table.rows ?? []).slice(0, 80)) {
      const courseId = row[idColumn]?.trim();
      const title = row[titleColumn]?.trim();
      const ectsValue = Number((row[ectsColumn] || "").replace(",", ".").replace(/[^0-9.]/g, ""));
      if (!courseId || !title || !Number.isFinite(ectsValue) || ectsValue < 0 || !/^\d{2,3}\.\d{3}$/.test(courseId)) continue;
      recognizedRows++;
      const courseType = typeColumn >= 0 ? row[typeColumn]?.trim().toUpperCase() : undefined;
      const groupId = groupColumn >= 0 ? row[groupColumn]?.trim() : "";
      const rowTime = timeColumn >= 0 ? row[timeColumn] || "" : "";
      const times = parseTimes(rowTime || `${row[startColumn] || ""} - ${row[endColumn] || ""}`);
      const day = dayColumn >= 0 ? parseWeekday(row[dayColumn] || "") : parseWeekday(rowTime);
      const date = dateColumn >= 0 ? parseDate(row[dateColumn] || "") : parseDate(rowTime);
      const sessions: Session[] = times && (day !== undefined || date)
        ? [{ id: `observed-${courseId}-${groupId || "unlabelled"}-${row.length}`, ...(day !== undefined ? { weekdays: [day] } : {}), ...(date ? { dates: [date] } : {}), start: times[0], end: times[1], source: { url: pageUrl, document: table.caption || "AAU Campus offering table", observedAt, evidence: "Visible read-only Campus table row; verify against the semester detail page.", verified: true } }]
        : [];
      const candidate = extracted.get(courseId) ?? { course: { courseId, title, ...(courseType ? { courseType } : {}), ects: ectsValue, required: false, registrationEligibility: "unknown" as const, prerequisiteStatus: "unknown" as const, groups: [], source: { url: pageUrl, document: table.caption || "AAU Campus offering table", observedAt, evidence: "Extracted from visible read-only Campus table. Curriculum requirement and eligibility are not inferred.", verified: true } }, groups: new Map<string, Session[]>() };
      if (groupId && sessions.length) candidate.groups.set(groupId, [...(candidate.groups.get(groupId) ?? []), ...sessions]);
      extracted.set(courseId, candidate);
    }
  }
  const courses = [...extracted.values()].map(({ course, groups }) => ({ ...course, groups: [...groups.entries()].map(([groupId, sessions]) => ({ groupId, sessions })) }));
  if (!recognizedRows) warnings.push("No course rows with recognizable course ID, title, and ECTS columns were found. Keep the current page open and import reviewed planner data instead.");
  else warnings.push("Extracted rows are observations, not a completed curriculum plan. Course requirements, group relationships, eligibility, prerequisites, and missing session details must be verified before these courses can be scheduled.");
  return { courses: courses.slice(0, 150), recognizedRows, warnings };
}

export function parseRegisteredCourseIds(tables: CampusTable[], pageKind: string): string[] {
  if (pageKind !== "registered-courses") return [];
  const ids = new Set<string>();
  for (const table of tables.slice(0, 16)) {
    const idColumn = headerIndex(table.headers ?? [], /^(lv[\s-]?nr|lva[\s-]?nr|course[\s-]?id|lv[\s-]?nummer|nummer|id)$/);
    if (idColumn < 0) continue;
    for (const row of (table.rows ?? []).slice(0, 80)) {
      const id = row[idColumn]?.trim();
      if (id && /^\d{2,3}\.\d{3}$/.test(id)) ids.add(id);
    }
  }
  return [...ids];
}

export function parseAcademicProgressTables(tables: CampusTable[]): ProgressExtraction {
  const passed = new Map<string, string>();
  const failed = new Set<string>();
  const uncertain = new Set<string>();
  const preparatory = /vorstudien|preparatory|welcome|supplementary|erganzung|bruckenkurs|zusatzfach|orientierungsveranstaltung/i;
  const positive = /^(?:bestanden|positiv|passed|positive|anerkannt|angerechnet|be)$/i;
  const negative = /(?:nicht bestanden|negativ|failed|not passed|abgebrochen|cancelled|nicht beurteilt)/i;
  for (const table of tables.slice(0, 16)) {
    const headers = table.headers ?? [];
    const idColumn = headerIndex(headers, /^(lv[\s-]?nr|lva[\s-]?nr|course[\s-]?id|lv[\s-]?nummer|nummer|id)$/);
    const titleColumn = headerIndex(headers, /(bezeichnung|lehrveranstaltung|veranstaltung|course|titel|title|name)/);
    const statusColumn = headerIndex(headers, /(status|ergebnis|beurteilung|note|grade|result)/);
    const isGradeColumn = statusColumn >= 0 && /(note|grade)/i.test(headers[statusColumn] || "");
    if (idColumn < 0 || statusColumn < 0) continue;
    for (const row of (table.rows ?? []).slice(0, 80)) {
      const courseId = row[idColumn]?.trim();
      const status = row[statusColumn]?.trim() || "";
      const title = titleColumn >= 0 ? row[titleColumn]?.trim() || "" : "";
      if (!courseId || !/^\d{2,3}\.\d{3}$/.test(courseId)) continue;
      const normalizedTitle = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (preparatory.test(normalizedTitle)) { uncertain.add(courseId); continue; }
      if (negative.test(status) || (isGradeColumn && /^5(?:[.,]0)?$/.test(status))) failed.add(courseId);
      else if (positive.test(status) || /^[1-4](?:[.,]0)?$/.test(status)) passed.set(courseId, title);
      else uncertain.add(courseId);
    }
  }
  for (const id of failed) passed.delete(id);
  const warnings = passed.size
    ? ["Positive results are review candidates only. Confirm the applicable curriculum version and course equivalence before adding any ID to completedCourseIds; preparatory, failed, and unclear records are not counted."]
    : ["No positive result candidates could be read from the visible results tables. Failed, preparatory, or unclear results were not counted."];
  return { passedCourseIds: [...passed.keys()], passedCourses: [...passed.entries()].map(([courseId, title]) => ({ courseId, ...(title ? { title } : {}) })), failedCourseIds: [...failed], uncertainCourseIds: [...uncertain], warnings };
}
