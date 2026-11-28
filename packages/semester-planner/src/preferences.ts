import type { SchedulePreferences, ScheduleCourse } from "../../scheduler/src/index.js";

const days: Record<string, number> = {
  monday: 0, montag: 0, понедельник: 0,
  tuesday: 1, dienstag: 1, вторник: 1,
  wednesday: 2, mittwoch: 2, среда: 2,
  thursday: 3, donnerstag: 3, четверг: 3,
  friday: 4, freitag: 4, пятница: 4,
  saturday: 5, samstag: 5, суббота: 5,
  sunday: 6, sonntag: 6, воскресенье: 6,
};

export type ParsedPlanningPreferences = { preferences: SchedulePreferences; requiredCourseIds: string[]; excludedCourseIds: string[]; notes: string[] };

function normalized(value: string) { return value.toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, ""); }

function timeValue(value: string): string | undefined {
  const match = /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|uhr)?/i.exec(value);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (/pm/i.test(match[3] || "") && hour < 12) hour += 12;
  if (/am/i.test(match[3] || "") && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return undefined;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function parsePlanningPreferences(text: string, courses: ScheduleCourse[] = []): ParsedPlanningPreferences {
  const value = normalized(text);
  const notes: string[] = [];
  const preferences: SchedulePreferences = { minimizeGaps: true };
  const ects = /(?:about|around|approximately|at least|target|for|with|approx|ca\.?|ungefahr|circa|mindestens|mind\.?)\s*(\d{1,2})(?:[.,]\d+)?\s*(?:ects|credits?|punkte)?|\b(\d{1,2})\s*(?:ects|credits?|credit points|punkte)\b|(?:примерно|около|на|минимум)\s*(\d{1,2})\s*(?:ects|кредит\w*)/i.exec(value);
  const ectsValue = Number(ects?.[1] ?? ects?.[2] ?? ects?.[3]);
  if (Number.isFinite(ectsValue) && ectsValue >= 0 && ectsValue <= 60) preferences.targetEcts = ectsValue;
  else { preferences.targetEcts = 30; notes.push("No workload target was given; using the soft default of 30 ECTS."); }

  const hardSignal = /\b(cannot|can't|cant|must|need|unavailable|keep .+ free|strict|nicht|kein|muss|kann nicht|frei bleiben)\b|нельзя|не могу|обязательно|без занятий|должен|должна/i.test(value);
  const softSignal = /\b(prefer|would like|ideally|rather|preferably|mochte|lieber|wunsch)\b|предпочитаю|хотелось бы|лучше бы/i.test(value);
  const freeSignal = /\b(free|off|frei|frei haben|keine kurse|keine vorlesung|day off|no classes)\b|без занятий|выходн|свободн/i.test(value);
  const dayHardSignal = /cannot attend|can't attend|cant attend|cannot do|can't do|cant do|not available on|unavailable(?: on)?|nicht teilnehmen|kann nicht kommen|kann nicht teilnehmen|недоступен|не могу прийти/i.test(value)
    || /no\s+(?:monday|mondays|montag|tuesday|tuesdays|dienstag|wednesday|wednesdays|mittwoch|thursday|thursdays|donnerstag|friday|fridays|freitag|saturday|saturdays|samstag|sunday|sundays|sonntag)\s+classes?|no\s+classes?\s+(?:on\s+)?(?:monday|mondays|montag|tuesday|tuesdays|dienstag|wednesday|wednesdays|mittwoch|thursday|thursdays|donnerstag|friday|fridays|freitag|saturday|saturdays|samstag|sunday|sundays|sonntag)/i.test(value);
  const hardDaysOff: number[] = [];
  const preferredDaysOff: number[] = [];
  for (const [day, number] of Object.entries(days)) {
    const ruStem: Record<number, string> = { 0: "понедельник", 1: "вторник", 2: "сред", 3: "четверг", 4: "пятниц", 5: "суббот", 6: "воскресень" };
    const dayMentioned = value.includes(day) || value.includes(ruStem[number] || "\u0000");
    if (!dayMentioned) continue;
    if ((freeSignal && hardSignal) || dayHardSignal) hardDaysOff.push(number);
    else if (freeSignal || softSignal) preferredDaysOff.push(number);
  }
  if (hardDaysOff.length) preferences.hardDaysOff = [...new Set(hardDaysOff)];
  if (preferredDaysOff.length) preferences.preferredDaysOff = [...new Set(preferredDaysOff)];

  const timePattern = "(\\d{1,2}(?:[:.]\\d{2})?\\s*(?:am|pm|uhr)?)";
  const before = new RegExp(`(?:no classes before|not before|earliest start|earliest at|nicht vor|keine kurse vor|не раньше|не раньше чем|занятия не раньше)\\s*${timePattern}`, "i").exec(value);
  const beforeTime = timeValue(before?.[1] ?? "");
  if (beforeTime) {
    if ((hardSignal || /no classes before/i.test(value)) && !softSignal) preferences.earliestStart = beforeTime;
    else (preferences as SchedulePreferences & { preferredEarliestStart?: string }).preferredEarliestStart = beforeTime;
  }
  const after = new RegExp(`(?:no classes after|finish by|latest end|not after|nicht nach|keine kurse nach|заканчивать до|не позже)\\s*${timePattern}`, "i").exec(value);
  const afterTime = timeValue(after?.[1] ?? "");
  if (afterTime) {
    if ((hardSignal || /no classes after/i.test(value)) && !softSignal) preferences.latestEnd = afterTime;
    else (preferences as SchedulePreferences & { preferredLatestEnd?: string }).preferredLatestEnd = afterTime;
  }

  for (const [day, weekday] of Object.entries(days)) {
    const ruStem: Record<number, string> = { 0: "понедельник", 1: "вторник", 2: "сред", 3: "четверг", 4: "пятниц", 5: "суббот", 6: "воскресень" };
    if (!value.includes(day) && !value.includes(ruStem[weekday] || "\u0000")) continue;
    const dayPattern = `(?:${day}s?|${day.replace(/day$/, "day(?:s)?")}|${ruStem[weekday]}\\w*)`;
    const afterWork = new RegExp(`(?:work|arbeiten|arbeite|работаю)\\s+(?:(?:on|am|po|по)\\s+)?${dayPattern}\\s+(?:after|ab|nach|после)\\s*${timePattern}`, "i").exec(value);
    const beforeWork = new RegExp(`(?:work|arbeiten|arbeite|работаю)\\s+(?:(?:on|am|po|по)\\s+)?${dayPattern}\\s+(?:before|bis|до)\\s*${timePattern}`, "i").exec(value);
    const start = timeValue(afterWork?.[1] ?? "");
    const end = timeValue(beforeWork?.[1] ?? "");
    if (start) (preferences.unavailable ??= []).push({ weekday, start, end: "23:59" });
    if (end) (preferences.unavailable ??= []).push({ weekday, start: "00:00", end });
  }
  if (preferences.unavailable?.length) {
    preferences.unavailable = [...new Map(preferences.unavailable.map((block) => [`${block.weekday}|${block.start}|${block.end}`, block])).values()];
  }

  const clauses = value.split(/[.!?;,]|\b(?:but|and|while|whereas)\b|(?:но|и)/i).map((clause) => clause.trim()).filter(Boolean);
  const requiredCourseIds: string[] = [];
  const excludedCourseIds: string[] = [];
  const exclusionSignal = /\b(don't want|do not want|exclude|remove|skip|avoid|not take|ohne|nicht nehmen|nicht belegen|will nicht)\b|не хочу|исключи|убрать|без курса/i;
  const inclusionSignal = /\b(definitely|must take|want to take|include|unbedingt|muss belegen|mochte belegen)\b|хочу взять|обязательно включи|обязательно беру/i;
  for (const course of courses) {
    const title = normalized(course.title);
    const titleWords = title.split(" ").filter((word) => word.length > 4);
    const mention = [normalized(course.courseId), title, ...titleWords].find((candidate) => candidate.length > 2 && value.includes(candidate));
    if (!mention) continue;
    const clause = clauses.find((candidate) => candidate.includes(mention)) || value;
    if (exclusionSignal.test(clause)) excludedCourseIds.push(course.courseId);
    else if (inclusionSignal.test(clause)) requiredCourseIds.push(course.courseId);
  }
  preferences.minimizeCampusDays = /minimi[sz]e .*(campus )?days|fewer days|less days|weniger tage|so wenige tage|меньше дней|минимум дней/i.test(value);
  if (preferences.minimizeCampusDays) notes.push("Minimize campus days is treated as a flexible preference.");
  return { preferences, requiredCourseIds: [...new Set(requiredCourseIds)], excludedCourseIds: [...new Set(excludedCourseIds)], notes };
}
