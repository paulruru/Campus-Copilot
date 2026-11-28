import navigation from "../../../knowledge/aau-navigation.json" with { type: "json" };
import workflows from "../../../knowledge/student-workflows.json" with { type: "json" };
import terminology from "../../../knowledge/academic-terminology.json" with { type: "json" };
import scheduling from "../../../knowledge/scheduling-rules.json" with { type: "json" };

export type Locale = "en" | "de" | "ru";
export type GuideRoute = { id: string; label: string; aliases: string[]; url?: string; verified?: boolean; section: string };
export type GuideAnswer = { locale: Locale; answer: string; workflowId?: string; links: Array<{ label: string; url: string }>; matched: boolean; needsAi: boolean; context: string[] };

function normalize(value: string): string {
  return value.toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function detectLocale(text: string): Locale {
  if (/[\u0400-\u04FF]/u.test(text)) return "ru";
  if (/[äöüß]/i.test(text) || /\b(wie|wo|was|wann|noten|prüfung|studium|lehrveranstaltung|stundenplan|anmeldung|bitte|danke)\b/i.test(text)) return "de";
  return "en";
}

export function classifyMode(text: string): "guide" | "planner" | "unknown" {
  const value = normalize(text);
  const plannerSignals = ["plan my semester", "plan my next semester", "semester plan", "plan next semester", "build a schedule", "create a schedule", "schedule with", "semesterplanner", "plan my courses", "ects", "stundenplan erstellen", "semester planen", "studienplan", "распланировать семестр", "план на семестр", "составить расписание", "подобрать курсы", "расписание на семестр", "wednesdays free", "no classes before", "minimize campus days", "mittwoch frei", "по средам выходной", "не раньше"];
  if (plannerSignals.some((signal) => value.includes(normalize(signal)))) return "planner";
  if (/\b(?:also|and|plus|too|instead|keep|make|leave)\b.{0,45}\b(?:free|off|clear|unavailable)\b|\b(?:friday|wednesday|monday|tuesday|thursday)\b.{0,30}\b(?:free|off|clear)\b|\b(?:тоже|ещё|и)\b.{0,35}\b(?:свободн|выходн)|\b(?:freitag|mittwoch|montag|dienstag|donnerstag)\b.{0,25}\bfrei\b/i.test(value)) return "planner";
  const guideSignals = workflows.workflows.flatMap((workflow) => workflow.triggers).map(normalize);
  if (guideSignals.some((signal) => signal.length > 2 && value.includes(signal))) return "guide";
  return "unknown";
}

export function getRoutes(): GuideRoute[] {
  return navigation.items.map((item) => ({ id: item.id, label: item.label, aliases: item.aliases, ...(item.url ? { url: item.url } : {}), ...(item.verified ? { verified: item.verified } : {}), section: item.section }));
}

export function getNavigationItem(id: string) {
  return navigation.items.find((item) => item.id === id);
}

export function getKnowledgeContext(question: string, limit = 4): string[] {
  const normalized = normalize(question);
  const words = new Set(normalized.split(" ").filter((word) => word.length > 2));
  const candidates = workflows.workflows.map((workflow) => {
    const terms = [workflow.id, ...workflow.triggers].map(normalize);
    const score = terms.reduce((total, term) => total + (term && normalized.includes(term) ? (term.length > 5 ? 3 : 1) : 0), 0)
      + terms.reduce((total, term) => total + (term.split(" ").some((word) => words.has(word)) ? 0.25 : 0), 0);
    return { score, text: `${workflow.id}: ${workflow.answer.en}` };
  }).filter((candidate) => candidate.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  const nav = navigation.items.map((item) => {
    const terms = [item.label, ...item.aliases].map(normalize);
    const score = terms.reduce((total, term) => total + (term && normalized.includes(term) ? 2 : 0), 0);
    return { score, text: `${item.section} > ${item.label}: ${item.description.en}` };
  }).filter((candidate) => candidate.score > 0).sort((a, b) => b.score - a.score).slice(0, 2);
  const vocab = terminology.terms.filter((term) => normalized.includes(normalize(term.label)) || normalized.includes(normalize(term.german))).slice(0, 3).map((term) => `${term.label} = ${term.german} (${term.en}): ${term.note.en}`);
  const rules = scheduling.rules.filter((rule) => /exam|course|semester|ects|credit|grade|registration/i.test(rule.text)).slice(0, 2).map((rule) => rule.text);
  return [...candidates.map((item) => item.text), ...nav.map((item) => item.text), ...vocab, ...rules].slice(0, limit + 3);
}

function workflowScore(question: string, triggers: string[]): number {
  const normalized = normalize(question);
  const tokens = new Set(normalized.split(" ").filter((word) => word.length > 2));
  return triggers.reduce((total, raw) => {
    const trigger = normalize(raw);
    if (!trigger) return total;
    if (normalized.includes(trigger)) return total + (trigger.length >= 6 ? 4 : 2);
    const triggerWords = trigger.split(" ").filter((word) => word.length > 2);
    if (triggerWords.length >= 2 && triggerWords.every((word) => tokens.has(word))) return total + 3;
    return total;
  }, 0);
}

export function answerGuide(question: string): GuideAnswer {
  const locale = detectLocale(question);
  const ranked = workflows.workflows.map((workflow) => ({ workflow, score: workflowScore(question, workflow.triggers) })).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const context = getKnowledgeContext(question);
  if (!best || best.score < 2) {
    const greeting = /^(?:hi|hello|hey|привет|здравствуйте|добрый день|hallo|guten tag)[!. ]*$/i.test(question.trim());
    const answer = greeting
      ? locale === "ru" ? "Привет! Я помогу с сайтом AAU и учебным планом. Что хочешь найти?" : locale === "de" ? "Hallo! Ich helfe dir mit dem AAU Campus und deinem Studienplan. Was möchtest du finden?" : "Hi! I can help with the AAU Campus website and your study plan. What would you like to find?"
      : locale === "ru" ? "В локальном справочнике пока нет точного ответа на этот вопрос. Уточните, что именно нужно найти в Campus или в учебном плане." : locale === "de" ? "Im lokalen AAU-Wegweiser finde ich dazu noch keine passende Information. Was genau möchtest du im Campus oder im Studienplan finden?" : "I don't have a matching local AAU guide entry for that yet. What are you trying to find in Campus or your study plan?";
    return { locale, answer, links: [], matched: false, needsAi: false, context };
  }
  const selected = best.workflow;
  const links = [...new Set(selected.routeIds)].flatMap((id) => {
    const item = getNavigationItem(id);
    return item?.url && item.verified ? [{ label: item.label, url: item.url }] : [];
  });
  return { locale, answer: selected.answer[locale], workflowId: selected.id, links, matched: true, needsAi: false, context };
}
