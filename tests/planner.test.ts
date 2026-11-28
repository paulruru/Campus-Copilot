import { describe, expect, it } from "vitest";
import { parseAcademicProgressTables, parseOfferingTables } from "../packages/semester-planner/src/collector.js";
import { parsePlanningPreferences } from "../packages/semester-planner/src/preferences.js";
import { solveSchedule, type ScheduleCourse } from "../packages/scheduler/src/index.js";

describe("semester planner data and preferences", () => {
  it("keeps explicit time preferences hard and preferred times soft", () => {
    const hard = parsePlanningPreferences("I cannot attend on Wednesday and no classes before 10 AM; target 25 ECTS");
    expect(hard.preferences.hardDaysOff).toEqual([2]);
    expect(hard.preferences.earliestStart).toBe("10:00");
    expect(hard.preferences.targetEcts).toBe(25);
    const soft = parsePlanningPreferences("I would prefer Wednesday free and no classes before 10");
    expect(soft.preferences.preferredDaysOff).toEqual([2]);
    expect(soft.preferences.preferredEarliestStart).toBe("10:00");
    expect(soft.preferences.hardDaysOff).toBeUndefined();
  });

  it("parses exclusions, requested courses, and work-time blocks", () => {
    const courses: ScheduleCourse[] = [{ courseId: "311.200", title: "Physics for Engineers", ects: 6, groups: [] }, { courseId: "311.300", title: "Analysis I", ects: 5, groups: [] }];
    const parsed = parsePlanningPreferences("I do not want to take Physics and definitely want to take Analysis. I work on Mondays after 2 PM.", courses);
    expect(parsed.excludedCourseIds).toContain("311.200");
    expect(parsed.requiredCourseIds).toContain("311.300");
    expect(parsed.preferences.unavailable?.[0]).toEqual({ weekday: 0, start: "14:00", end: "23:59" });
  });

  it("selects one exercise alternative while retaining a required lecture", () => {
    const courses: ScheduleCourse[] = [
      { courseId: "311.200", title: "Physics Lecture", courseType: "VO", ects: 4, required: true, registrationEligibility: "eligible", prerequisiteStatus: "met", groups: [{ groupId: "VO", sessions: [{ id: "vo", weekdays: [0], start: "10:00", end: "12:00" }] }] },
      { courseId: "311.201", title: "Physics Exercise A", courseType: "UE", ects: 2, choiceGroup: "physics-exercises", choiceRequired: true, registrationEligibility: "eligible", prerequisiteStatus: "met", groups: [{ groupId: "A", sessions: [{ id: "ue-a", weekdays: [2], start: "10:00", end: "12:00" }] }] },
      { courseId: "311.202", title: "Physics Exercise B", courseType: "UE", ects: 2, choiceGroup: "physics-exercises", choiceRequired: true, registrationEligibility: "eligible", prerequisiteStatus: "met", groups: [{ groupId: "B", sessions: [{ id: "ue-b", weekdays: [1], start: "10:00", end: "12:00" }] }] },
    ];
    const result = solveSchedule({ courses, preferences: { hardDaysOff: [1], targetEcts: 6 } });
    expect(result.status).toBe("ok");
    expect(result.solutions[0]?.courses.map((course) => course.courseId).sort()).toEqual(["311.200", "311.201"]);
    expect(result.solutions[0]?.totalEcts).toBe(6);
  });

  it("does not invent a schedule when only unverified offerings are available", () => {
    const result = solveSchedule({ courses: [{ courseId: "x", title: "X", ects: 6, required: true, registrationEligibility: "unknown", prerequisiteStatus: "unknown", groups: [{ groupId: "not eligible", sessions: [{ id: "x1", weekdays: [0], start: "10:00", end: "12:00" }] }] }], preferences: {} });
    expect(result.status).toBe("no-solution");
    expect(result.warnings.join(" ")).toContain("registration eligibility is unknown");
  });

  it("extracts only explicit offering fields and does not infer eligibility", () => {
    const result = parseOfferingTables([{ headers: ["LV-Nr", "Bezeichnung", "LV-Art", "ECTS", "Gruppe", "Wochentag", "Zeit"], rows: [["311.200", "Analysis I", "VO", "4", "1", "Mo", "10:00 - 12:00"]] }], "https://campus.aau.at/lv", "2026-11-28T00:00:00Z");
    expect(result.recognizedRows).toBe(1);
    expect(result.courses[0]?.courseType).toBe("VO");
    expect(result.courses[0]?.groups[0]?.sessions[0]?.weekdays).toEqual([0]);
    expect(result.courses[0]?.registrationEligibility).toBe("unknown");
  });

  it("reads meeting times from an explicitly linked AAU course detail page without guessing eligibility", () => {
    const result = parseOfferingTables([{ caption: "Lehrveranstaltungstermine", headers: ["Gruppe", "Wochentag", "Beginn", "Ende", "Datum"], rows: [["Gruppe 2", "Freitag", "10:00", "12:00", "12.03.2027"]] }], "https://campus.aau.at/lv/detail?lvnr=311200", "2026-11-28T00:00:00Z", { courseId: "311.200", title: "Analysis I", courseType: "VO", ects: 4, courseUrl: "https://campus.aau.at/lv/detail?lvnr=311200" });
    expect(result.recognizedRows).toBe(1);
    expect(result.courses[0]).toMatchObject({ courseId: "311.200", title: "Analysis I", registrationEligibility: "unknown", groups: [{ groupId: "Gruppe 2", sessions: [{ weekdays: [4], start: "10:00", end: "12:00", dates: ["2027-03-12"] }] }] });
    expect(result.courses[0]?.groups[0]?.sessions[0]?.source?.verified).toBe(true);
  });

  it("keeps positive results as review candidates and excludes failures and preparatory courses", () => {
    const progress = parseAcademicProgressTables([{ headers: ["LV-Nr", "Bezeichnung", "Note"], rows: [["311.200", "Analysis I", "2"], ["311.201", "Physics", "5"], ["900.001", "Preparatory Course", "1"], ["900.002", "Ergänzungsprüfung", "1"]] }]);
    expect(progress.passedCourseIds).toEqual(["311.200"]);
    expect(progress.passedCourses).toEqual([{ courseId: "311.200", title: "Analysis I" }]);
    expect(progress.failedCourseIds).toEqual(["311.201"]);
    expect(progress.uncertainCourseIds).toContain("900.001");
    expect(progress.uncertainCourseIds).toContain("900.002");
  });
});
