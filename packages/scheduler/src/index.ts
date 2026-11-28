export type Session = {
  id: string;
  weekdays?: number[];
  dates?: string[];
  startDate?: string;
  endDate?: string;
  start: string;
  end: string;
  label?: string;
  source?: FactSource;
};

export type FactSource = {
  url?: string;
  document?: string;
  page?: number;
  observedAt?: string;
  evidence?: string;
  verified: boolean;
};

export type CourseGroup = {
  groupId: string;
  sessions: Session[];
};

export type ScheduleCourse = {
  courseId: string;
  title: string;
  courseType?: string;
  courseUrl?: string;
  ects: number;
  required?: boolean;
  /** Courses sharing this key are alternatives for one requirement. */
  choiceGroup?: string;
  /** Require one member of choiceGroup, even if every member has required=false. */
  choiceRequired?: boolean;
  track?: "major" | "minor";
  recommendedSemester?: number;
  alreadyRegistered?: boolean;
  registeredGroupId?: string;
  eligible?: boolean;
  registrationEligibility?: "eligible" | "ineligible" | "unknown";
  prerequisiteStatus?: "met" | "unmet" | "unknown";
  prerequisiteCourseIds?: string[];
  prerequisiteEvidence?: FactSource;
  curriculumSource?: FactSource;
  groups: CourseGroup[];
  source?: FactSource;
};

export type TimeBlock = {
  weekday: number;
  start: string;
  end: string;
};

export type SchedulePreferences = {
  hardDaysOff?: number[];
  earliestStart?: string;
  latestEnd?: string;
  unavailable?: TimeBlock[];
  preferredDaysOff?: number[];
  preferredEarliestStart?: string;
  preferredLatestEnd?: string;
  preferredGroupIds?: string[];
  requiredCourseIds?: string[];
  excludedCourseIds?: string[];
  targetEcts?: number;
  minimizeCampusDays?: boolean;
  minimizeGaps?: boolean;
};

export type ScheduleInput = {
  courses: ScheduleCourse[];
  preferences: SchedulePreferences;
  alternatives?: number;
};

export type ScheduledCourse = {
  courseId: string;
  title: string;
  courseType?: string;
  courseUrl?: string;
  required?: boolean;
  choiceGroup?: string;
  track?: "major" | "minor";
  recommendedSemester?: number;
  ects: number;
  groupId: string;
  sessions: Session[];
  source?: FactSource;
  curriculumSource?: FactSource;
};

export type ScheduleResult = {
  status: "ok" | "no-solution";
  solutions: Array<{
    courses: ScheduledCourse[];
    totalEcts: number;
    score: number;
    weekdaysOnCampus: number[];
    satisfiedPreferences: string[];
    tradeoffs: string[];
  }>;
  conflictReasons: string[];
  warnings: string[];
  exploredNodes: number;
};

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MAX_COURSES = 24;
const MAX_OPTIONS = 14;
const MAX_NODES = 100_000;

function minute(time: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) throw new Error(`Invalid time: ${time}`);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) throw new Error(`Invalid time: ${time}`);
  return h * 60 + m;
}

function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (day + 6) % 7;
}

function validSession(session: Session): void {
  const start = minute(session.start);
  const end = minute(session.end);
  if (end <= start) throw new Error(`Session ${session.id} must end after it starts`);
  for (const day of session.weekdays ?? []) {
    if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error(`Invalid weekday in ${session.id}`);
  }
  for (const date of session.dates ?? []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
      throw new Error(`Invalid date in ${session.id}: ${date}`);
    }
  }
}

function sameOccurrence(a: Session, b: Session): boolean {
  const aStart = minute(a.start);
  const aEnd = minute(a.end);
  const bStart = minute(b.start);
  const bEnd = minute(b.end);
  if (aStart >= bEnd || bStart >= aEnd) return false;

  const aDates = new Set(a.dates ?? []);
  const bDates = new Set(b.dates ?? []);
  for (const date of aDates) {
    if (bDates.has(date)) return true;
    if (b.weekdays?.includes(isoWeekday(date)) && withinDateRange(date, b)) return true;
  }
  for (const date of bDates) {
    if (a.weekdays?.includes(isoWeekday(date)) && withinDateRange(date, a)) return true;
  }

  for (const aDay of a.weekdays ?? []) {
    if (!b.weekdays?.includes(aDay)) continue;
    if (dateRangesOverlap(a, b)) return true;
  }
  return false;
}

function withinDateRange(date: string, session: Session): boolean {
  return (!session.startDate || date >= session.startDate) && (!session.endDate || date <= session.endDate);
}

function dateRangesOverlap(a: Session, b: Session): boolean {
  const start = [a.startDate, b.startDate].filter(Boolean).sort().at(-1);
  const end = [a.endDate, b.endDate].filter(Boolean).sort()[0];
  return !start || !end || start <= end;
}

export function sessionsOverlap(a: Session, b: Session): boolean {
  validSession(a);
  validSession(b);
  return sameOccurrence(a, b);
}

function conflicts(candidate: CourseGroup, selected: ScheduledCourse[]): boolean {
  return candidate.sessions.some((session) =>
    selected.some((course) => course.sessions.some((other) => sessionsOverlap(session, other))),
  );
}

function hasHardViolation(group: CourseGroup, preferences: SchedulePreferences): string | undefined {
  for (const session of group.sessions) {
    for (const weekday of preferences.hardDaysOff ?? []) {
      const meetsOnDay = (session.weekdays ?? []).includes(weekday) || (session.dates ?? []).some((date) => isoWeekday(date) === weekday);
      if (meetsOnDay) return `${DAY_NAMES[weekday]} was marked as a required day off`;
    }
    if (preferences.earliestStart && minute(session.start) < minute(preferences.earliestStart)) {
      return `A session starts before ${preferences.earliestStart}`;
    }
    if (preferences.latestEnd && minute(session.end) > minute(preferences.latestEnd)) {
      return `A session ends after ${preferences.latestEnd}`;
    }
    for (const block of preferences.unavailable ?? []) {
      const meetsOnDay = (session.weekdays ?? []).includes(block.weekday) || (session.dates ?? []).some((date) => isoWeekday(date) === block.weekday);
      if (meetsOnDay && minute(session.start) < minute(block.end) && minute(block.start) < minute(session.end)) {
        return `A session overlaps an unavailable block on ${DAY_NAMES[block.weekday]}`;
      }
    }
  }
  return undefined;
}

function summarize(schedule: ScheduledCourse[], preferences: SchedulePreferences) {
  const daySet = new Set<number>();
  for (const course of schedule) for (const session of course.sessions) {
    for (const day of session.weekdays ?? []) daySet.add(day);
    for (const date of session.dates ?? []) daySet.add(isoWeekday(date));
  }
  const days = [...daySet].sort((a, b) => a - b);
  const ects = schedule.reduce((sum, course) => sum + course.ects, 0);
  const satisfied: string[] = [];
  const tradeoffs: string[] = [];
  for (const day of preferences.preferredDaysOff ?? []) {
    if (!daySet.has(day)) satisfied.push(`${DAY_NAMES[day]} free`);
    else tradeoffs.push(`${DAY_NAMES[day]} is not free`);
  }
  if (preferences.earliestStart) satisfied.push(`No class before ${preferences.earliestStart}`);
  if (preferences.latestEnd) satisfied.push(`No class after ${preferences.latestEnd}`);
  if (preferences.preferredEarliestStart && schedule.every((course) => course.sessions.every((session) => minute(session.start) >= minute(preferences.preferredEarliestStart!)))) satisfied.push(`Preferred start after ${preferences.preferredEarliestStart}`);
  if (preferences.preferredLatestEnd && schedule.every((course) => course.sessions.every((session) => minute(session.end) <= minute(preferences.preferredLatestEnd!)))) satisfied.push(`Preferred finish by ${preferences.preferredLatestEnd}`);
  if (preferences.targetEcts !== undefined) {
    if (ects >= preferences.targetEcts) satisfied.push(`At least ${preferences.targetEcts} ECTS`);
    else tradeoffs.push(`${preferences.targetEcts - ects} ECTS below the ${preferences.targetEcts} ECTS target`);
  }
  return { days, ects, satisfied, tradeoffs };
}

function score(schedule: ScheduledCourse[], preferences: SchedulePreferences): number {
  const { days, ects } = summarize(schedule, preferences);
  let result = preferences.targetEcts === undefined ? 0 : Math.abs(ects - preferences.targetEcts) * 12;
  for (const day of preferences.preferredDaysOff ?? []) {
    if (days.includes(day)) result += 120;
  }
  for (const course of schedule) {
    if (preferences.preferredGroupIds?.length && !preferences.preferredGroupIds.includes(course.groupId)) result += 24;
    for (const session of course.sessions) {
      if (preferences.preferredEarliestStart) result += Math.max(0, minute(preferences.preferredEarliestStart) - minute(session.start)) / 3;
      if (preferences.preferredLatestEnd) result += Math.max(0, minute(session.end) - minute(preferences.preferredLatestEnd)) / 3;
    }
  }
  if (preferences.minimizeCampusDays) result += days.length * 7;
  if (preferences.minimizeGaps) {
    const ranges = new Map<number, Array<[number, number]>>();
    for (const course of schedule) for (const session of course.sessions) {
      for (const day of session.weekdays ?? []) ranges.set(day, [...(ranges.get(day) ?? []), [minute(session.start), minute(session.end)]]);
      for (const date of session.dates ?? []) {
        const day = isoWeekday(date);
        ranges.set(day, [...(ranges.get(day) ?? []), [minute(session.start), minute(session.end)]]);
      }
    }
    for (const spans of ranges.values()) {
      const sorted = spans.sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < sorted.length; i++) result += Math.max(0, sorted[i]![0] - sorted[i - 1]![1] - 30) / 15;
    }
  }
  return result;
}

export function solveSchedule(input: ScheduleInput): ScheduleResult {
  if (input.courses.length > MAX_COURSES) throw new Error(`At most ${MAX_COURSES} courses are supported per solve`);
  if (input.courses.length === 0) return { status: "no-solution", solutions: [], conflictReasons: ["No course requirements or actual offerings were supplied."], warnings: [], exploredNodes: 0 };
  const preferences = input.preferences ?? {};
  const alternatives = Math.max(1, Math.min(5, input.alternatives ?? 3));
  const warnings: string[] = [];
  const requiredIds = new Set(preferences.requiredCourseIds ?? []);
  const excludedIds = new Set(preferences.excludedCourseIds ?? []);
  const overlap = [...requiredIds].filter((id) => excludedIds.has(id));
  if (overlap.length) return { status: "no-solution", solutions: [], conflictReasons: [`${overlap.join(", ")} is both required and excluded.`], warnings: [], exploredNodes: 0 };
  const seenIds = new Set<string>();
  const courses = input.courses.map((course) => {
    if (!course.courseId || !course.title || course.ects < 0 || !Number.isFinite(course.ects)) throw new Error("Course identity and non-negative ECTS are required");
    if (seenIds.has(course.courseId)) throw new Error(`Duplicate course identifier: ${course.courseId}`);
    seenIds.add(course.courseId);
    const eligibility = course.registrationEligibility ?? (course.eligible === true ? "eligible" : course.eligible === false ? "ineligible" : "unknown");
    const prerequisites = course.prerequisiteStatus ?? "unknown";
    if (eligibility !== "eligible") warnings.push(`${course.title}: registration eligibility is ${eligibility}.`);
    if (prerequisites !== "met") warnings.push(`${course.title}: prerequisite status is ${prerequisites}${course.prerequisiteCourseIds?.length ? ` (${course.prerequisiteCourseIds.join(", ")})` : ""}.`);
    if (course.alreadyRegistered && !course.registeredGroupId) warnings.push(`${course.title}: its registered group is unknown; no group is assumed.`);
    const excluded = excludedIds.has(course.courseId);
    const groups = (!excluded && eligibility === "eligible" && prerequisites === "met" ? course.groups : [])
      .filter((group) => group.sessions.length > 0)
      .filter((group) => !course.alreadyRegistered || Boolean(course.registeredGroupId && group.groupId === course.registeredGroupId));
    if (groups.length > MAX_OPTIONS) throw new Error(`Course ${course.courseId} has too many groups`);
    for (const group of groups) for (const session of group.sessions) validSession(session);
    return { ...course, required: Boolean(course.required || course.alreadyRegistered || requiredIds.has(course.courseId)), registrationEligibility: eligibility, prerequisiteStatus: prerequisites, groups };
  });
  if (courses.every((course) => course.groups.length === 0)) {
    return { status: "no-solution", solutions: [], conflictReasons: ["No verified, eligible course group with a usable session time is available for this semester."], warnings, exploredNodes: 0 };
  }

  const unknownRequired = [...requiredIds].filter((id) => !seenIds.has(id));
  if (unknownRequired.length) return { status: "no-solution", solutions: [], conflictReasons: [`Required course identifier not found in collected offerings: ${unknownRequired.join(", ")}.`], warnings, exploredNodes: 0 };

  type Option = { course: (typeof courses)[number]; group: CourseGroup };
  type Unit = { key: string; required: boolean; options: Option[]; titles: string[] };
  const units: Unit[] = [];
  const choices = new Map<string, (typeof courses)[number][]>();
  for (const course of courses) {
    if (course.choiceGroup) choices.set(course.choiceGroup, [...(choices.get(course.choiceGroup) ?? []), course]);
    else units.push({ key: course.courseId, required: Boolean(course.required), options: course.groups.map((group) => ({ course, group })), titles: [course.title] });
  }
  for (const [key, members] of choices) {
    const explicitlyRequired = members.some((course) => requiredIds.has(course.courseId));
    const restrictedMembers = explicitlyRequired ? members.filter((course) => requiredIds.has(course.courseId)) : members;
    units.push({
      key,
      required: explicitlyRequired || members.some((course) => course.choiceRequired || course.required),
      options: restrictedMembers.flatMap((course) => course.groups.map((group) => ({ course, group }))),
      titles: members.map((course) => course.title),
    });
  }
  units.sort((a, b) => a.options.length - b.options.length);

  let exploredNodes = 0;
  const found = new Map<string, { courses: ScheduledCourse[]; score: number; days: number[]; ects: number; satisfied: string[]; tradeoffs: string[] }>();
  const rejectedHard = new Set<string>(units.filter((unit) => unit.required && unit.options.length === 0).map((unit) => `${unit.titles.join(" / ")}: no verified eligible group with a usable schedule is available.`));
  const walk = (index: number, selected: ScheduledCourse[]) => {
    if (++exploredNodes > MAX_NODES) return;
    if (index === units.length) {
      const summary = summarize(selected, preferences);
      const key = selected.map((c) => `${c.courseId}:${c.groupId}`).sort().join("|");
      found.set(key, { courses: [...selected], score: score(selected, preferences), days: summary.days, ects: summary.ects, satisfied: summary.satisfied, tradeoffs: summary.tradeoffs });
      return;
    }
    const unit = units[index]!;
    if (!unit.required) walk(index + 1, selected);
    for (const { course, group } of unit.options) {
      const violation = hasHardViolation(group, preferences);
      if (violation) { rejectedHard.add(violation); continue; }
      if (conflicts(group, selected)) continue;
      selected.push({ courseId: course.courseId, title: course.title, ...(course.courseType ? { courseType: course.courseType } : {}), ...(course.courseUrl ? { courseUrl: course.courseUrl } : {}), required: Boolean(course.required || course.alreadyRegistered || requiredIds.has(course.courseId)), ...(course.choiceGroup ? { choiceGroup: course.choiceGroup } : {}), ...(course.track ? { track: course.track } : {}), ...(course.recommendedSemester ? { recommendedSemester: course.recommendedSemester } : {}), ects: course.ects, groupId: group.groupId, sessions: group.sessions, source: course.source, curriculumSource: course.curriculumSource });
      walk(index + 1, selected);
      selected.pop();
    }
  };
  walk(0, []);

  const solutions = [...found.values()].sort((a, b) => a.score - b.score || b.ects - a.ects).slice(0, alternatives).map((item) => ({
    courses: item.courses,
    totalEcts: item.ects,
    score: item.score,
    weekdaysOnCampus: item.days,
    satisfiedPreferences: item.satisfied,
    tradeoffs: item.tradeoffs,
  }));

  const conflictReasons = solutions.length ? [] : rejectedHard.size
    ? [...rejectedHard].slice(0, 4)
    : ["No conflict-free combination of the available course groups satisfies the required course set."];
  if (exploredNodes > MAX_NODES) conflictReasons.push("The search reached its safety limit; narrow the offered courses or groups.");
  return { status: solutions.length ? "ok" : "no-solution", solutions, conflictReasons, warnings, exploredNodes };
}

export const weekdayName = (day: number) => DAY_NAMES[day] ?? "Unknown day";
