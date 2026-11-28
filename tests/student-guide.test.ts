import { describe, expect, it } from "vitest";
import { answerGuide, classifyMode, getRoutes } from "../packages/student-guide/src/index.js";

describe("local AAU Student Guide", () => {
  it("answers Wi-Fi instructions without retrieving credentials or calling AI", () => {
    const answer = answerGuide("How do I connect to university Wi-Fi?");
    expect(answer.matched).toBe(true);
    expect(answer.workflowId).toBe("wifi");
    expect(answer.answer).toContain("WLAN Access Code");
    expect(answer.answer).toContain("will not read or send them");
    expect(answer.needsAi).toBe(false);
  });

  it("explains the library route with a non-guaranteed activation warning", () => {
    const answer = answerGuide("How do I register for library access?");
    expect(answer.answer).toContain("Meine Einstellungen");
    expect(answer.answer).toContain("can vary");
  });

  it("separates grades, registered exams, and course registrations", () => {
    expect(answerGuide("Where can I see my grades?").answer).toContain("Meine Prüfungsleistungen");
    expect(answerGuide("How can I check my exam registrations?").answer).toContain("Meine Prüfungen");
    expect(answerGuide("How do I register for a course?").answer).toContain("LV Anmeldung");
  });

  it("gives enrollment-document guidance without asserting legal sufficiency", () => {
    const answer = answerGuide("Where can I download my enrollment confirmation?");
    expect(answer.answer).toContain("Meine Bestätigungen");
    expect(answer.answer).toContain("legal or immigration sufficiency");
  });

  it("provides timetable export steps and correct course-type explanations", () => {
    expect(answerGuide("How can I export my timetable?").answer).toContain("Meine Termine");
    const terms = answerGuide("What is the difference between VO and KS?").answer;
    expect(terms).toContain("Vorlesung");
    expect(terms).toContain("Kurs");
    expect(terms).toContain("not register for every alternative group");
  });

  it("answers Russian and German questions in the user's language", () => {
    expect(answerGuide("Где посмотреть оценки?").answer).toContain("Meine Prüfungsleistungen");
    expect(answerGuide("Wo finde ich meine Noten?").locale).toBe("de");
  });

  it("uses a single optional model path only for unmatched questions and known routes remain curated", () => {
    const unknown = answerGuide("Can I submit a particular application form?");
    expect(unknown.matched).toBe(false);
    expect(unknown.needsAi).toBe(false);
    expect(getRoutes().find((route) => route.id === "visitenkarte")?.url).toBe("https://campus.aau.at/sp/ctl/visitenkarte");
  });

  it("classifies obvious planner and guide questions", () => {
    expect(classifyMode("Plan my next semester")).toBe("planner");
    expect(classifyMode("Where can I see my grades?")).toBe("guide");
    expect(classifyMode("I would like more time for studying")).toBe("unknown");
    expect(classifyMode("Friday should also be free")).toBe("planner");
    expect(classifyMode("Привет, я только поступил, расскажи как работает сайт.")).toBe("guide");
  });
});
