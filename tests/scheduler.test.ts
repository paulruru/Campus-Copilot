import { describe, expect, it } from "vitest";
import { sessionsOverlap, solveSchedule } from "../packages/scheduler/src/index.js";
import fixture from "../fixtures/demo-offerings.json";

describe("schedule solver", () => {
  it("detects recurring overlaps on the same weekday only", () => {
    expect(sessionsOverlap({ id: "a", weekdays: [0], start: "10:00", end: "12:00" }, { id: "b", weekdays: [0], start: "11:00", end: "13:00" })).toBe(true);
    expect(sessionsOverlap({ id: "a", weekdays: [0], start: "10:00", end: "12:00" }, { id: "b", weekdays: [1], start: "10:00", end: "12:00" })).toBe(false);
  });

  it("compares irregular dates rather than matching weekdays alone", () => {
    expect(sessionsOverlap({ id: "a", dates: ["2027-04-09"], start: "10:00", end: "12:00" }, { id: "b", dates: ["2027-04-16"], start: "10:00", end: "12:00" })).toBe(false);
    expect(sessionsOverlap({ id: "a", dates: ["2027-04-09"], start: "10:00", end: "12:00" }, { id: "b", weekdays: [4], startDate: "2027-03-01", endDate: "2027-06-30", start: "11:00", end: "13:00" })).toBe(true);
  });

  it("selects alternative groups that satisfy hard day and start constraints and ranks ECTS", () => {
    const courses = fixture.courses as Parameters<typeof solveSchedule>[0]["courses"];
    const result = solveSchedule({ courses, preferences: { hardDaysOff: [2], earliestStart: "10:00", targetEcts: 16, minimizeGaps: true }, alternatives: 3 });
    expect(result.status).toBe("ok");
    expect(result.solutions[0].totalEcts).toBe(16);
    expect(result.solutions[0].weekdaysOnCampus).not.toContain(2);
    expect(result.solutions[0].courses.find((course) => course.courseId === "DEMO-101")?.groupId).toBe("B");
    expect(result.solutions[0].courses.find((course) => course.courseId === "DEMO-303")?.groupId).toBe("B");
  });

  it("returns a reason when hard constraints make every group impossible", () => {
    const result = solveSchedule({ courses: [{ courseId: "x", title: "X", ects: 6, required: true, registrationEligibility: "eligible", prerequisiteStatus: "met", groups: [{ groupId: "A", sessions: [{ id: "x1", weekdays: [2], start: "09:00", end: "10:00" }] }] }], preferences: { hardDaysOff: [2], earliestStart: "10:00" } });
    expect(result.status).toBe("no-solution");
    expect(result.conflictReasons.join(" ")).toContain("Wednesday");
  });

  it("preserves source evidence on the chosen courses", () => {
    const courses = fixture.courses as Parameters<typeof solveSchedule>[0]["courses"];
    const result = solveSchedule({ courses, preferences: { hardDaysOff: [2], earliestStart: "10:00", targetEcts: 16 } });
    expect(result.solutions[0].courses.every((course) => course.source?.verified === false)).toBe(true);
  });

  it("does not treat missing prerequisite data as proof that a required course is valid", () => {
    const result = solveSchedule({ courses: [{ courseId: "req", title: "Required course", ects: 5, required: true, registrationEligibility: "eligible", prerequisiteStatus: "unknown", prerequisiteCourseIds: ["PRE-1"], groups: [{ groupId: "A", sessions: [{ id: "s1", weekdays: [0], start: "10:00", end: "12:00" }] }] }], preferences: {} });
    expect(result.status).toBe("no-solution");
    expect(result.warnings.join(" ")).toContain("prerequisite status is unknown");
  });
});
