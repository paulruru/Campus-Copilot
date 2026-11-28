import { normalizeProgrammeText, recognizeProgramme, type ProgrammeKey } from "./programmes.js";
import { loadIndexedCurriculum, type CurriculumCourseCandidate, type CurriculumManifest, type CurriculumManifestEntry, type IndexedCurriculum } from "./indexing.js";
import verifiedPlanJson from "../../../knowledge/curricula/verified-recommended-plans.json" with { type: "json" };

type VerifiedCourse = {
  position?: string;
  title: string;
  type?: string;
  components?: Array<{ type: string; ects: number }>;
  ects: number;
  requirement: "mandatory" | "elective";
  prerequisite?: string;
  module?: string;
  track?: string;
  recommendedSemesterRange?: number[];
};
type VerifiedSemester = { semester: number; printedTotalEcts?: number; page: number; courses: VerifiedCourse[] };
type VerifiedBlock = { name: string; semesterRange: number[]; ects: number; requirement: "mandatory" | "elective"; courses?: Array<{ title: string; type: string; ects: number }> };
type VerifiedProgramme = {
  name: string;
  curriculumVersion: string;
  effectiveDate: string;
  amendmentEffectiveDate?: string;
  source: string;
  planPages: number[];
  requirementPages: number[];
  applicabilityPages: number[];
  recommendation: string;
  applicabilityNote: string;
  sourceNotes?: string[];
  semesterAllocation?: string;
  semesters?: VerifiedSemester[];
  branches?: Record<string, VerifiedBlock[]>;
};
const verifiedProgrammes = verifiedPlanJson.programmes as Record<ProgrammeKey, VerifiedProgramme>;

export type CurriculumResolution = {
  status: "selected" | "ambiguous" | "not-found" | "not-recognized";
  programmeKey?: ProgrammeKey;
  programmeName?: string;
  selected?: CurriculumManifestEntry;
  options: CurriculumManifestEntry[];
  reason?: string;
  warnings: string[];
};

export function isCurriculumQuestion(question: string): boolean {
  return /curricul|study plan|degree structure|degree requirements|degree credits|ects|mandatory course|compulsory course|elective|prerequisit|first semester|second semester|third semester|fourth semester|fifth semester|sixth semester|semester (?:one|two|three|four|five|six)|major|minor|course component|lecture and exercise|subjects should i take|courses should i take|what (?:subjects|courses|classes) should i|what subjects (?:do|should)|graduat|studienplan|studienverlauf|studienaufbau|pflichtfach|pflichtveranstaltung|wahlpflicht|voraussetzung|semester|studienabschluss|studium abschließen|куррикул|учебн.{0,10}план|семестр|обязательн.{0,8}курс|какие предметы|предмет.{0,12}(?:брать|выбрать|нужно)|специализац/i.test(question);
}

export function resolveCurriculum(manifest: CurriculumManifest, programmeValue: string, studyStartYear?: number, requestedVersion?: string): CurriculumResolution {
  const programme = recognizeProgramme(programmeValue);
  if (!programme) return { status: "not-recognized", options: [], warnings: ["The student programme is not one of the supported AAU programmes or the profile label is unclear."] };
  const options = manifest.documents.filter((entry) => entry.programmeKey === programme.key).sort((a, b) => (a.curriculumVersion || a.filename).localeCompare(b.curriculumVersion || b.filename));
  if (!options.length) return { status: "not-found", programmeKey: programme.key, programmeName: programme.name, options: [], warnings: [`No local ${programme.name} curriculum PDF has been indexed yet. Add it under knowledge/curricula/ and run pnpm curricula:index.`] };

  const warnings: string[] = [];
  if (requestedVersion?.trim()) {
    const version = normalizeProgrammeText(requestedVersion);
    const matches = options.filter((entry) => entry.curriculumVersion && normalizeProgrammeText(entry.curriculumVersion) === version);
    if (matches.length === 1) {
      const selected = matches[0]!;
      warnings.push(...applicabilityWarnings(selected, studyStartYear));
      return { status: "selected", programmeKey: programme.key, programmeName: programme.name, selected, options, reason: "explicit-version-match", warnings };
    }
    if (matches.length > 1) return { status: "ambiguous", programmeKey: programme.key, programmeName: programme.name, options: matches, warnings: ["More than one local document has that version label. The index will not combine or guess between them."] };
    return { status: "ambiguous", programmeKey: programme.key, programmeName: programme.name, options, warnings: [`The requested curriculum version “${requestedVersion}” was not found among the local files.`] };
  }

  if (studyStartYear && programme.key === "ibec" && studyStartYear < 2024) {
    return { status: "ambiguous", programmeKey: programme.key, programmeName: programme.name, options, warnings: [`The supplied IBEC PDF is version 24W.2, for students starting from winter semester 2024/25. The PDF allows some students under version 19W to continue until 2028-03-31, but that older curriculum is not in the local files. The student's applicable version cannot be selected from this data.`] };
  }
  if (studyStartYear && programme.key === "dmcc" && studyStartYear < 2025) {
    return { status: "ambiguous", programmeKey: programme.key, programmeName: programme.name, options, warnings: [`The supplied DMCC PDF is version 25W.1, which applies to students starting from winter semester 2025/26. It cannot be assumed to apply to a student who started in ${studyStartYear}.`] };
  }
  if (studyStartYear && programme.key === "rai" && studyStartYear < 2022) {
    return { status: "ambiguous", programmeKey: programme.key, programmeName: programme.name, options, warnings: [`The supplied Robotics and AI PDF is version 22W.2 and its initial applicability begins with winter semester 2022/23. A prior-cohort curriculum is not included in the local files.`] };
  }

  if (options.length === 1) {
    const selected = options[0]!;
    warnings.push(...applicabilityWarnings(selected, studyStartYear));
    return { status: "selected", programmeKey: programme.key, programmeName: programme.name, selected, options, reason: "only-local-version", warnings };
  }

  if (studyStartYear) {
    const applicableByWindow = options.filter((entry) => entry.validFromYear !== undefined && entry.validFromYear <= studyStartYear && (entry.validToYear === undefined || studyStartYear <= entry.validToYear));
    if (applicableByWindow.length === 1) {
      const selected = applicableByWindow[0]!;
      if (selected.transitionalProvisionPages?.length) return { status: "ambiguous", programmeKey: programme.key, programmeName: programme.name, options: applicableByWindow, warnings: [`The version window matches study-start year ${studyStartYear}, but the PDF contains transitional provisions on page${selected.transitionalProvisionPages.length === 1 ? "" : "s"} ${selected.transitionalProvisionPages.join(", ")}. Confirm which provision applies before selecting this version.`] };
      warnings.push(`Selected the local version whose indexed validity window covers study-start year ${studyStartYear}. Transitional provisions must still be reviewed before treating it as final.`);
      return { status: "selected", programmeKey: programme.key, programmeName: programme.name, selected, options, reason: "validity-window-match", warnings };
    }
  }
  return { status: "ambiguous", programmeKey: programme.key, programmeName: programme.name, options, warnings: ["Several local curriculum versions are available, and their applicability cannot be distinguished from the supplied profile data. No newest-version default is applied."] };
}

function applicabilityWarnings(entry: CurriculumManifestEntry, studyStartYear?: number): string[] {
  const warnings: string[] = [];
  if (entry.programmeKey === "ibec" && !studyStartYear) warnings.push("The supplied IBEC PDF is version 24W.2. Its transition provision allows some students under version 19W to continue until 2028-03-31; confirm the student's curriculum version before relying on this plan.");
  if (entry.programmeKey === "rai" && !studyStartYear) warnings.push("The supplied Robotics and AI PDF includes a non-structural amendment effective 2026-10-01 that the source says applies to all students; confirm any individual profile-specific requirements.");
  if (studyStartYear && entry.validFromYear !== undefined && studyStartYear < entry.validFromYear) warnings.push(`The indexed curriculum starts in ${entry.validFromYear}, after the student's study-start year ${studyStartYear}; check the transition rules.`);
  else if (studyStartYear && entry.validToYear !== undefined && studyStartYear > entry.validToYear) warnings.push(`The indexed curriculum ended in ${entry.validToYear}, before the student's study-start year ${studyStartYear}; check the transition rules.`);
  else if (!entry.validFromYear || !studyStartYear) warnings.push("The local source is available, but its validity for this student cohort is not fully established from indexed metadata.");
  return warnings;
}

function pageScore(question: string, text: string): number {
  const questionWords = new Set(normalizeProgrammeText(question).split(" ").filter((word) => word.length > 2));
  const pageWords = new Set(normalizeProgrammeText(text).split(" ").filter((word) => word.length > 2));
  let score = 0;
  for (const word of questionWords) if (pageWords.has(word)) score++;
  if (/anhang|appendix/i.test(text) && /semester|study plan|studienplan|subjects|courses|courses should|subjects should/i.test(question)) score += 3;
  if (/voraussetzung|prerequisite/i.test(text) && /prerequisit|voraussetzung/i.test(question)) score += 4;
  if (/major|minor/i.test(text) && /major|minor/i.test(question)) score += 4;
  return score;
}

function sourceLabel(document: IndexedCurriculum, pages: number[]): string {
  const unique = [...new Set(pages)].sort((a, b) => a - b).slice(0, 8);
  const pageLabel = unique.length ? `p. ${unique.join(", ")}` : "page not identified";
  return `Source: ${document.source.filename}, ${pageLabel}.`;
}

function degreeSemester(question: string): number | undefined {
  const normalized = normalizeProgrammeText(question);
  const patterns: Array<[number, RegExp[]]> = [
    [1, [/\b(first|1st|one|1) semester\b/, /\bsemester (?:one|1)\b/, /\berste[sn]? semester\b/, /перв(?:ый|ом) семестр(?:е|а)?/]],
    [2, [/\b(second|2nd|two|2) semester\b/, /\bsemester (?:two|2)\b/, /\bzweite[sn]? semester\b/, /втор(?:ой|ом) семестр(?:е|а)?/]],
    [3, [/\b(third|3rd|three|3) semester\b/, /\bsemester (?:three|3)\b/, /\bdritte[sn]? semester\b/, /трет(?:ий|ьем) семестр(?:е|а)?/]],
    [4, [/\b(fourth|4th|four|4) semester\b/, /\bsemester (?:four|4)\b/, /\bvierten? semester\b/, /четверт(?:ый|ом) семестр(?:е|а)?/]],
    [5, [/\b(fifth|5th|five|5) semester\b/, /\bsemester (?:five|5)\b/, /\bfünft(?:es|en) semester\b/, /пят(?:ый|ом) семестр(?:е|а)?/]],
    [6, [/\b(sixth|6th|six|6) semester\b/, /\bsemester (?:six|6)\b/, /\bsechste[sn]? semester\b/, /шест(?:ой|ом) семестр(?:е|а)?/]],
    [7, [/\b(seventh|7th|seven|7) semester\b/, /\bsemester (?:seven|7)\b/, /\bsiebte[sn]? semester\b/, /седьм(?:ой|ом) семестр(?:е|а)?/]],
    [8, [/\b(eighth|8th|eight|8) semester\b/, /\bsemester (?:eight|8)\b/, /\bachte[sn]? semester\b/, /восьм(?:ой|ом) семестр(?:е|а)?/]],
  ];
  return patterns.find(([, regexes]) => regexes.some((regex) => regex.test(normalized)))?.[0];
}

function findCourseMention(question: string, courses: CurriculumCourseCandidate[]): CurriculumCourseCandidate | undefined {
  const normalized = normalizeProgrammeText(question);
  return [...courses].sort((a, b) => b.title.length - a.title.length).find((course) => {
    if (course.courseId && question.includes(course.courseId)) return true;
    const title = normalizeProgrammeText(course.title);
    return title.length > 5 && normalized.includes(title);
  });
}

export type CurriculumAnswer = { answer: string; links: Array<{ label: string; url: string }>; resolution: CurriculumResolution };

function answerLocale(question: string): "en" | "de" | "ru" {
  if (/[\u0400-\u04FF]/u.test(question)) return "ru";
  if (/\b(wie|wo|was|wann|welche|studium|lehrveranstaltung|pflichtfach|wahlfach)\b/i.test(question)) return "de";
  return "en";
}

function formatVerifiedCourse(course: VerifiedCourse): string {
  const parts = [course.position, course.title, course.module, course.track].filter(Boolean);
  const components = course.components?.length
    ? course.components.map((component) => `${component.type} ${component.ects} ECTS`).join(" + ")
    : course.type || "course type not stated";
  return `- ${parts.join(" — ")} | ${components} | ${course.ects} ECTS | ${course.requirement}${course.recommendedSemesterRange ? ` | recommended across semesters ${course.recommendedSemesterRange[0]}–${course.recommendedSemesterRange[1]}` : ""}${course.prerequisite ? ` | prerequisite: ${course.prerequisite}` : ""}`;
}

function verifiedPlannerRows(document: IndexedCurriculum, requestText: string): { rows: CurriculumCourseCandidate[]; notes: string[]; semester?: number } | undefined {
  if (!document.programmeKey) return undefined;
  const plan = verifiedProgrammes[document.programmeKey];
  if (!plan || document.source.filename.toLowerCase() !== plan.source.toLowerCase() || document.curriculumVersion !== plan.curriculumVersion) return undefined;
  const semester = requestedSemester(requestText);
  if (!semester) return { rows: [], notes: ["Choose the recommended semester first. The verified appendix rows are kept separate from live course offerings."] };
  if (plan.branches) return { semester, rows: [], notes: ["This IBEC appendix assigns subject blocks to semester ranges, not to exact LV rows by individual semester. A timetable cannot be generated from those ranges alone."] };
  const semesterPlan = plan.semesters?.find((item) => item.semester === semester);
  if (!semesterPlan) return { semester, rows: [], notes: [`The verified local curriculum has no semester ${semester} recommendation table.`] };
  const rows: CurriculumCourseCandidate[] = [];
  const notes: string[] = [];
  for (const course of semesterPlan.courses) {
    if (course.requirement === "elective" || course.recommendedSemesterRange) {
      notes.push(`${course.title} is an elective or semester-range recommendation; choose it manually after checking the applicable track and current LV details.`);
      continue;
    }
    const parts = course.components?.length ? course.components : [{ type: course.type || "", ects: course.ects }];
    for (const component of parts) {
      const sourceExcerpt = `${course.position ? `${course.position} ` : ""}${course.title}; ${component.type}; ${component.ects} ECTS; recommended semester ${semester}.`;
      rows.push({
        title: course.title,
        ...(component.type ? { courseType: component.type } : {}),
        ects: component.ects,
        semester,
        requirementKind: "mandatory",
        ...(course.prerequisite ? { prerequisiteText: course.prerequisite } : {}),
        page: semesterPlan.page,
        section: "recommended-study-plan",
        sourceExcerpt,
        reviewRequired: true,
      });
    }
  }
  if (notes.length) notes.push("Electives were not silently treated as required courses in the timetable optimizer.");
  return { semester, rows, notes };
}

function verifiedSemesterEvidence(programmeKey: ProgrammeKey, programmeValue: string, semester: number, question: string): { text: string; pages: number[] } | undefined {
  const programme = verifiedProgrammes[programmeKey];
  if (!programme) return undefined;
  if (programme.branches) {
    const branchKey = /ljubljana/i.test(programmeValue) ? "ljubljanaJoint" : "standard";
    const branch = programme.branches[branchKey];
    if (!branch) return undefined;
    const relevant = branch.filter((block) => semester >= block.semesterRange[0]! && semester <= block.semesterRange[1]!);
    const locale = answerLocale(question);
    const head = locale === "ru"
      ? `Структурированные данные для ${programme.name}, рекомендуемый семестр ${semester}, направление ${branchKey === "standard" ? "International Business and Economics" : "совместная программа с Университетом Любляны"}.`
      : locale === "de"
        ? `Strukturierte Daten für ${programme.name}, empfohlenes Semester ${semester}, Studienzweig ${branchKey === "standard" ? "International Business and Economics" : "gemeinsames Programm mit der Universität Ljubljana"}.`
        : `Structured evidence for ${programme.name}, recommended semester ${semester}, ${branchKey === "standard" ? "standard study branch" : "University of Ljubljana joint-programme branch"}.`;
    const rows = relevant.map((block) => `- ${block.name} | recommended semester range ${block.semesterRange[0]}–${block.semesterRange[1]} | ${block.ects} ECTS across this whole block | ${block.requirement}${block.courses?.length ? ` | course-level allocation to an individual semester is not stated (examples in this block: ${block.courses.map((course) => `${course.title} (${course.type}, ${course.ects} ECTS)`).join("; ")})` : ""}`);
    const precision = locale === "ru"
      ? "Источник даёт диапазоны семестров для блоков, а не отдельный список курсов второго семестра. ECTS в строках — сумма всего блока; их нельзя складывать как нагрузку одного семестра."
      : locale === "de"
        ? "Die Quelle nennt Semesterbereiche für Fächerblöcke, aber keine genaue LV-Liste pro Semester. Die ECTS gelten für den gesamten Block und dürfen nicht als Semester-Summe addiert werden."
        : "The source gives semester ranges for subject blocks, not an exact LV list for this individual semester. ECTS figures are totals for each whole block and must not be added as one semester's workload.";
    return { text: [head, ...rows, precision, programme.applicabilityNote, ...(programme.sourceNotes || []), `Source: ${programme.source}, recommendation page ${programme.planPages[0]}; course structure pages ${programme.requirementPages?.join(", ") || "not listed"}; applicability pages ${programme.applicabilityPages.join(", ")}.`].join("\n"), pages: [...programme.planPages, ...(programme.requirementPages || []), ...programme.applicabilityPages] };
  }

  const semesterPlan = programme.semesters?.find((item) => item.semester === semester);
  if (!semesterPlan) return undefined;
  const rows = semesterPlan.courses.filter((course) => !course.recommendedSemesterRange || (semester >= course.recommendedSemesterRange[0]! && semester <= course.recommendedSemesterRange[1]!));
  const componentRows = rows.map(formatVerifiedCourse);
  const mandatoryRows = rows.filter((course) => course.requirement === "mandatory" && !course.recommendedSemesterRange);
  const mandatoryTotal = Number(mandatoryRows.reduce((total, course) => total + course.ects, 0).toFixed(2));
  const locale = answerLocale(question);
  const heading = locale === "ru"
    ? `${programme.recommendation} для ${programme.name}, семестр ${semester}. Это рекомендуемая, а не обязательная последовательность.`
    : locale === "de"
      ? `${programme.recommendation} für ${programme.name}, Semester ${semester}. Dies ist eine Empfehlung, keine verbindliche Reihenfolge.`
      : `${programme.recommendation} for ${programme.name}, semester ${semester}. This is a recommended sequence, not a binding timetable.`;
  const total = semesterPlan.printedTotalEcts !== undefined
    ? `Official appendix total: ${semesterPlan.printedTotalEcts} ECTS; the listed rows sum locally to ${Number(rows.reduce((sum, course) => sum + course.ects, 0).toFixed(2))} ECTS.`
    : `Mandatory rows placed exactly in this semester sum locally to ${mandatoryTotal} ECTS. Elective choices and courses recommended across a semester range are not included in this subtotal.`;
  const componentNote = rows.some((course) => course.components && course.components.length > 1)
    ? "Combined course types list their components and component ECTS separately. Check LV Anmeldung for the live component listings and registration entries."
    : "Check LV Anmeldung for current course availability, components, and registration entries; the curriculum contains no live times or groups.";
  const pages = [...new Set([semesterPlan.page, ...programme.requirementPages, ...programme.applicabilityPages])];
  const notes = [...(programme.sourceNotes || []), programme.applicabilityNote];
  return { text: [heading, ...componentRows, total, componentNote, ...notes, `Source: ${programme.source}, recommended plan page ${semesterPlan.page}; requirement details pages ${programme.requirementPages.join(", ")}; applicability pages ${programme.applicabilityPages.join(", ")}.`].join("\n"), pages };
}

export async function answerCurriculumQuestion(input: {
  projectRoot: string;
  manifest: CurriculumManifest;
  question: string;
  programme?: string;
  studyStartYear?: number;
  curriculumVersion?: string;
}): Promise<CurriculumAnswer | undefined> {
  if (!isCurriculumQuestion(input.question)) return undefined;
  const programmeValue = input.programme || recognizeProgramme(input.question)?.name || "";
  if (!programmeValue) {
    return { answer: "I can look up the local AAU curriculum, but the programme is still unknown. I will check the authenticated profile if available; otherwise, tell me the programme once.", links: [], resolution: { status: "not-recognized", options: [], warnings: [] } };
  }
  const resolution = resolveCurriculum(input.manifest, programmeValue, input.studyStartYear, input.curriculumVersion);
  if (resolution.status === "not-found") return { answer: `${resolution.programmeName} is recognized, but no local curriculum PDF is indexed. No course requirements will be guessed.`, links: [], resolution };
  if (resolution.status !== "selected" || !resolution.selected) {
    const versions = resolution.options.map((entry) => `${entry.curriculumVersion || "version unclear"}${entry.effectiveDate ? ` (effective ${entry.effectiveDate})` : ""} — ${entry.filename}`).join("\n");
    return { answer: `${resolution.programmeName}: the supplied files do not establish which curriculum applies to this student.\n${versions || resolution.warnings.join(" ")}\n${resolution.warnings.join(" ")} Please provide the curriculum version or study-start year if it is not available in the authenticated profile.`, links: [], resolution };
  }
  const document = await loadIndexedCurriculum(input.projectRoot, resolution.selected);
  if (!document) return { answer: "The local curriculum index is missing its source data. Rebuild the curriculum index before relying on it.", links: [], resolution };

  const semester = degreeSemester(input.question);
  const verifiedPlan = resolution.programmeKey ? verifiedProgrammes[resolution.programmeKey] : undefined;
  const verified = semester && resolution.programmeKey && verifiedPlan
    && document.source.filename.toLowerCase() === verifiedPlan.source.toLowerCase()
    && document.curriculumVersion === verifiedPlan.curriculumVersion
      ? verifiedSemesterEvidence(resolution.programmeKey, programmeValue, semester, input.question)
      : undefined;
  let answer: string;
  let pages: number[];
  if (verified) {
    answer = verified.text;
    pages = verified.pages;
  } else if (semester && document.courses.some((course) => course.semester === semester)) {
    const candidates = document.courses.filter((course) => course.semester === semester);
    pages = [...new Set(candidates.map((course) => course.page))];
    const rows = candidates.map((course) => `- ${course.title} | ${course.courseType || "course type not stated"} | ${course.ects === undefined ? "ECTS not extracted" : `${course.ects} ECTS`} | ${course.requirementKind} | p. ${course.page}`);
    answer = [
      `Provisional structured curriculum candidates for semester ${semester} (${document.programmeName || resolution.programmeName}). These extracted rows still require review; they are not confirmed programme requirements.`,
      ...rows,
      `Source: ${sourceLabel(document, pages)}. Verify the original appendix and the applicable curriculum version before planning or registration.`,
    ].join("\n");
  } else if (/how many|total|graduate|graduation|degree credits|credits to|abschluss|studienabschluss|ECTS.*(need|degree)|сколько.*ECTS|сколько.*кредит/i.test(input.question) && document.degreeEcts) {
    pages = document.pages.filter((page) => /total|degree|graduat|abschluss|studienumfang|umfang|\d{3}\s*ECTS/i.test(page.text)).slice(0, 3).map((page) => page.page);
    answer = `The local curriculum requires ${document.degreeEcts} ECTS for the degree. ${sourceLabel(document, pages)} Check applicability to the student's cohort.`;
  } else if (/prerequisit|voraussetzung|entry requirement/i.test(input.question)) {
    const course = findCourseMention(input.question, document.courses);
    const prereqs = course?.prerequisiteText;
    pages = course ? [course.page] : document.pages.filter((page) => page.section === "prerequisites").slice(0, 3).map((page) => page.page);
    answer = prereqs
      ? `The indexed course row records this prerequisite information: ${prereqs}. Check the complete LV card and applicable curriculum for exceptions. Source: ${sourceLabel(document, pages)}`
      : "I could not associate a verified prerequisite with that course from the structured local data. Check the course's current LV card and the curriculum's prerequisite section.";
  } else {
    pages = semester ? [] : document.pages.map((page) => ({ page, score: pageScore(input.question, page.text) })).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map((item) => item.page.page);
    answer = semester
      ? `The verified local plan does not contain a semester ${semester} table for this programme. The source is ${document.source.filename}; no semester courses or totals were inferred.`
      : `I found the local ${document.programmeName || resolution.programmeName} curriculum, but could not match that question to verified structured course facts. Ask about a semester, a specific course, credits, or prerequisites. Source: ${document.source.filename}${pages.length ? `, pages ${pages.join(", ")}` : ""}.`;
  }
  if (resolution.warnings.length) answer += `\nApplicability: ${resolution.warnings.join(" ")}`;
  const amendmentNotes = document.warnings.filter((warning) => /amendment/i.test(warning));
  if (amendmentNotes.length) answer += `\nCurriculum amendment: ${amendmentNotes.join(" ")}`;
  if (document.transitionalProvisionPages.length) answer += `\nReview the transition provisions on page${document.transitionalProvisionPages.length === 1 ? "" : "s"} ${document.transitionalProvisionPages.join(", ")} for this cohort.`;
  const links = document.source.officialUrl ? [{ label: "Official curriculum", url: document.source.officialUrl }] : [];
  return { answer, links, resolution };
}

function requestedSemester(question: string): number | undefined {
  return degreeSemester(question);
}

export function prepareCurriculumPlannerRows(input: {
  document: IndexedCurriculum;
  requestText: string;
  completedCourseIds: string[];
  passedCourses?: Array<{ courseId: string; title?: string }>;
  offerings: Array<{ courseId: string; title: string; courseType?: string; courseUrl?: string; ects?: number; groups: Array<{ groupId: string; sessions: unknown[] }>; source?: unknown; registrationEligibility?: string }>;
  registeredCourseIds: string[];
}): { semester?: number; courses: Array<Record<string, unknown>>; completedCourseIds: string[]; matchedPassedCourseIds: string[]; matchedPassedTitles: string[]; notes: string[] } {
  const completed = new Set(input.completedCourseIds);
  const curated = verifiedPlannerRows(input.document, input.requestText);
  const semester = curated?.semester ?? requestedSemester(input.requestText);
  let notes: string[] = [...(curated?.notes || [])];
  const sourceRows = curated ? curated.rows : input.document.courses;
  const offeringById = new Map(input.offerings.map((course) => [course.courseId, course]));
  const offeringByTitle = new Map<string, typeof input.offerings>();
  for (const offering of input.offerings) {
    const title = normalizeProgrammeText(offering.title || "");
    if (title) offeringByTitle.set(title, [...(offeringByTitle.get(title) || []), offering]);
  }
  const mappedCandidates = sourceRows.map((candidate) => {
    const directOffering = candidate.courseId ? offeringById.get(candidate.courseId) : undefined;
    const titleMatches = offeringByTitle.get(normalizeProgrammeText(candidate.title)) || [];
    const candidateType = candidate.courseType;
    const typeMatches = candidateType ? titleMatches.filter((item) => !item.courseType || normalizeProgrammeText(item.courseType) === normalizeProgrammeText(candidateType)) : titleMatches;
    const offering = directOffering || (typeMatches.length === 1 ? typeMatches[0] : undefined);
    return { candidate, scheduleCourseId: directOffering?.courseId || offering?.courseId || candidate.courseId, offering };
  });
  const matchedPassedIds = new Set<string>();
  const matchedPassedTitles = new Set<string>();
  for (const id of input.completedCourseIds) if (sourceRows.some((course) => course.courseId === id || course.prerequisiteCourseIds?.includes(id)) || mappedCandidates.some((item) => item.scheduleCourseId === id)) matchedPassedIds.add(id);
  for (const item of mappedCandidates) {
    if (item.candidate.courseId && input.completedCourseIds.includes(item.candidate.courseId) && item.scheduleCourseId) completed.add(item.scheduleCourseId);
    if (item.scheduleCourseId && input.completedCourseIds.includes(item.scheduleCourseId)) completed.add(item.scheduleCourseId);
  }
  for (const passed of input.passedCourses || []) {
    if (sourceRows.some((course) => course.courseId === passed.courseId) || mappedCandidates.some((item) => item.scheduleCourseId === passed.courseId)) {
      matchedPassedIds.add(passed.courseId);
      continue;
    }
    if (!passed.title) continue;
    const title = normalizeProgrammeText(passed.title);
    const matching = mappedCandidates.filter((item) => normalizeProgrammeText(item.candidate.title) === title);
    if (matching.length !== 1 || !matching[0]!.scheduleCourseId) continue;
    completed.add(matching[0]!.scheduleCourseId!);
    matchedPassedIds.add(passed.courseId);
    matchedPassedTitles.add(passed.title);
  }
  let candidates = mappedCandidates.filter((item) => item.scheduleCourseId && item.candidate.ects !== undefined && !completed.has(item.scheduleCourseId) && !(item.candidate.courseId && completed.has(item.candidate.courseId)));
  if (semester) {
    candidates = candidates.filter((item) => item.candidate.semester === semester);
    notes.push(`Using locally indexed study-plan candidates tagged for semester ${semester}.`);
  } else {
    const bySemester = new Map<number, typeof candidates>();
    for (const item of candidates) if (item.candidate.semester) bySemester.set(item.candidate.semester, [...(bySemester.get(item.candidate.semester) || []), item]);
    const firstOutstanding = [...bySemester.keys()].sort((a, b) => a - b).find((number) => (bySemester.get(number) || []).some(({ candidate }) => candidate.requirementKind !== "optional"));
    if (firstOutstanding) {
      candidates = candidates.filter((item) => item.candidate.semester === firstOutstanding);
      notes.push(`No semester was specified. Using the earliest study-plan semester with outstanding course candidates (${firstOutstanding}); confirm it matches the student's current progression.`);
    } else {
      candidates = candidates.filter(({ candidate }) => candidate.requirementKind === "mandatory");
      notes.push("No semester-specific study-plan rows were available, so only explicitly mandatory course candidates were loaded.");
    }
  }
  const registered = new Set(input.registeredCourseIds);
  const plannerCourses = candidates.slice(0, 24).map(({ candidate, scheduleCourseId, offering }) => {
    const prereqText = candidate.prerequisiteText;
    const prerequisiteStatus = candidate.prerequisiteCourseIds?.length
      ? candidate.prerequisiteCourseIds.every((id) => completed.has(id)) ? "met" : "unmet"
      : prereqText && /\b(no prerequisites?|keine voraussetzung(?:en)?|nicht erforderlich|none)\b/i.test(prereqText) ? "met" : "unknown";
    return {
      courseId: scheduleCourseId,
      title: candidate.title,
      ...(candidate.courseType ? { courseType: candidate.courseType } : {}),
      ects: candidate.ects!,
      required: candidate.requirementKind === "mandatory",
      ...(candidate.track ? { track: candidate.track } : {}),
      ...(candidate.semester ? { recommendedSemester: candidate.semester } : {}),
      ...(candidate.prerequisiteCourseIds?.length ? { prerequisiteCourseIds: candidate.prerequisiteCourseIds } : {}),
      ...(registered.has(scheduleCourseId!) ? { alreadyRegistered: true, required: true } : {}),
      ...(offering?.courseUrl ? { courseUrl: offering.courseUrl } : {}),
      registrationEligibility: offering?.registrationEligibility || "unknown",
      prerequisiteStatus,
      ...(prereqText ? { prerequisiteEvidence: { document: input.document.source.filename, page: candidate.page, evidence: prereqText, verified: false } } : {}),
      groups: offering?.groups || [],
      curriculumSource: { document: input.document.source.filename, page: candidate.page, evidence: candidate.sourceExcerpt, verified: Boolean(curated) },
    };
  });
  if (!plannerCourses.length) notes.push("No remaining course rows with usable course IDs were extracted for this semester. Review the indexed PDF rows or add a reviewed planner JSON file.");
  if (candidates.length > 24) notes.push(`The local index found ${candidates.length} rows; the first 24 are loaded for this solve. Refine the semester or course set before planning.`);
  if (plannerCourses.some((course) => !((course.groups as unknown[]).length))) notes.push("The curriculum provides requirements, not current timetable data. Read LV Anmeldung for current offerings; no class times were inferred from the curriculum.");
  if (input.document.hasMajorMinorStructure) notes.push("This document contains DMCC Major/Minor structure. Verify that the selected Major and Minor requirement rows match the student's declared tracks before planning.");
  if (input.document.transitionalProvisionPages.length) notes.push(`Transitional provisions were detected on PDF page${input.document.transitionalProvisionPages.length === 1 ? "" : "s"} ${input.document.transitionalProvisionPages.join(", ")}. Confirm which rule applies to this student cohort.`);
  if (matchedPassedTitles.size) notes.push(`Positive results matched curriculum titles exactly: ${[...matchedPassedTitles].join(", ")}.`);
  return { ...(semester ? { semester } : {}), courses: plannerCourses, completedCourseIds: [...completed], matchedPassedCourseIds: [...matchedPassedIds], matchedPassedTitles: [...matchedPassedTitles], notes };
}
