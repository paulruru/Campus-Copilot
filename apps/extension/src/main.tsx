import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { recognizeProgramme } from "../../../packages/curriculum/src/programmes.js";
import { classifyMode } from "../../../packages/student-guide/src/index.js";
import "./style.css";

const API = "http://127.0.0.1:4317";
type Mode = "guide" | "planner";
type Route = { id: string; label: string; aliases: string[]; url?: string; verified?: boolean; section: string };
type Link = { label: string; url: string };
type Session = { id: string; weekdays?: number[]; dates?: string[]; startDate?: string; endDate?: string; start: string; end: string; label?: string };
type Course = { courseId: string; title: string; courseType?: string; courseUrl?: string; ects: number; required?: boolean; choiceGroup?: string; choiceRequired?: boolean; track?: "major" | "minor"; recommendedSemester?: number; alreadyRegistered?: boolean; registeredGroupId?: string; eligible?: boolean; registrationEligibility?: "eligible" | "ineligible" | "unknown"; prerequisiteStatus?: "met" | "unmet" | "unknown"; prerequisiteCourseIds?: string[]; groups: Array<{ groupId: string; sessions: Session[] }>; source?: { url?: string; document?: string; page?: number; observedAt?: string; evidence?: string; verified: boolean }; curriculumSource?: { url?: string; document?: string; page?: number; observedAt?: string; evidence?: string; verified: boolean } };
type Preferences = { hardDaysOff?: number[]; earliestStart?: string; latestEnd?: string; unavailable?: Array<{ weekday: number; start: string; end: string }>; preferredDaysOff?: number[]; preferredEarliestStart?: string; preferredLatestEnd?: string; preferredGroupIds?: string[]; requiredCourseIds?: string[]; excludedCourseIds?: string[]; targetEcts?: number; minimizeCampusDays?: boolean; minimizeGaps?: boolean };
type PlannerInput = { schemaVersion?: 1; programme?: string; curriculumVersion?: string; semester?: string; completedCourseIds?: string[]; passedCourseIds?: string[]; passedCourses?: Array<{ courseId: string; title?: string }>; registeredCourseIds?: string[]; curriculumNotes?: string[]; courses: Course[]; preferences?: Preferences };
type ScheduledCourse = { courseId: string; title: string; courseType?: string; courseUrl?: string; required?: boolean; choiceGroup?: string; track?: "major" | "minor"; recommendedSemester?: number; ects: number; groupId: string; sessions: Session[]; source?: Course["source"]; curriculumSource?: Course["curriculumSource"] };
type ScheduleResult = { status: "ok" | "no-solution"; conflictReasons: string[]; warnings: string[]; exploredNodes: number; solutions: Array<{ courses: ScheduledCourse[]; totalEcts: number; score: number; weekdaysOnCampus: number[]; satisfiedPreferences: string[]; tradeoffs: string[] }> };
type PlanReply = { programme: string | null; curriculumVersion: string | null; semester: string | null; result: ScheduleResult; notes: string[]; warnings: string[]; preliminary: boolean; manualRegistrationRequired: boolean };
type GuideReply = { answer: string; links: Link[]; matched: boolean; needsAi: boolean; aiAvailable: boolean; aiUsed?: boolean; diagnostics?: { inputTokens: number; outputTokens: number; estimatedUsd: number }; context: string[]; error?: string; fallback?: string };
type PageTable = { caption?: string; headers?: string[]; rows: string[][] };
type PageRead = { ok: boolean; error?: string; page?: { url: string; title: string; kind: string; language: string; loginRequired: boolean; sensitivePage: boolean; observedAt: string; programme?: string; studyStartYear?: number; curriculumVersion?: string; tables: PageTable[]; courseLinks?: Array<{ courseId: string; title: string; url: string }>; headings: string[]; text: string } };
type CollectionReply = { pageTitle: string; pageKind: string; courses: Course[]; recognizedRows: number; warnings: string[]; registeredCourseIds: string[]; progress: { passedCourseIds: string[]; passedCourses: Array<{ courseId: string; title?: string }>; failedCourseIds: string[]; uncertainCourseIds: string[]; warnings: string[] } };
type CurriculumReply = { source: string; pages: number; text: string; candidates: Array<{ courseId?: string; title: string; courseType?: string; ects?: number; semester?: number; reviewRequired: true }>; warnings: string[]; cacheHit: boolean; sentToOpenAI: false };
type CurriculumResolutionReply = { resolution: { status: "selected" | "ambiguous" | "not-found" | "not-recognized"; programmeKey?: string; programmeName?: string; selected?: { filename: string; curriculumVersion?: string; effectiveDate?: string; validFromYear?: number; validToYear?: number }; options: Array<{ filename: string; curriculumVersion?: string; effectiveDate?: string; validFromYear?: number; validToYear?: number }>; warnings: string[] }; selectedSummary?: { programmeName?: string; programmeCode?: string; curriculumVersion?: string; effectiveDate?: string; degreeEcts?: number; sourceFilename: string; pageCount: number; courseCandidateCount: number; hasMajorMinorStructure: boolean; officialUrl?: string } };
type CurriculumPlanReply = { input: PlannerInput; applicability: CurriculumResolutionReply["resolution"]; source: { filename: string; officialUrl?: string; pageCount: number; programmeName?: string; programmeCode?: string; curriculumVersion?: string; effectiveDate?: string; degreeEcts?: number; courseCandidateCount: number; hasMajorMinorStructure: boolean } };
type ChatMessage = { role: "user" | "assistant"; text: string; links?: Link[]; schedule?: ScheduleResult; planReply?: PlanReply; error?: boolean; mode?: Mode };
type ConversationTurn = { role: "user" | "assistant"; text: string };
type ConversationState = { programme?: string; curriculumVersion?: string; currentSemester?: number; targetSemester?: number; lastUnresolvedQuestion?: string; academicPreferences?: string[]; plannerActive?: boolean; scheduleSummary?: string };
type ProfileCache = { programme?: string; studyStartYear?: number; curriculumVersion?: string; cachedAt: number };

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const GUIDE_STARTERS = ["I'm new here. Help me get started.", "How do I connect to university Wi-Fi?", "Where can I see my grades?", "How do I register for exams?", "Where can I download my enrollment confirmation?", "What is the difference between VO and KS?"];
const PLANNER_STARTERS = ["Plan my next semester", "Build a schedule with Wednesdays free", "Help me select courses for 30 ECTS", "Which mandatory courses should I take next?"];

function isCampusUrl(value?: string): boolean {
  try { const url = new URL(value || ""); return url.protocol === "https:" && url.hostname === "campus.aau.at"; }
  catch { return false; }
}

function renderText(text: string) {
  const rows = text.split(/\r?\n/);
  const output: React.ReactNode[] = [];
  const inline = (value: string, key: string) => value.split(/(\*\*[^*]+\*\*)/g).map((part, index) => part.startsWith("**") && part.endsWith("**") ? <strong key={`${key}-${index}`}>{part.slice(2, -2)}</strong> : part);
  let index = 0;
  while (index < rows.length) {
    if (/^\s*\|.*\|\s*$/.test(rows[index] || "")) {
      const tableRows: string[][] = [];
      while (index < rows.length && /^\s*\|.*\|\s*$/.test(rows[index] || "")) {
        const cells = (rows[index] || "").trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
        if (!cells.every((cell) => /^:?-{3,}:?$/.test(cell))) tableRows.push(cells);
        index++;
      }
      if (tableRows.length) output.push(<div className="answer-table-scroll" key={`table-${index}`}><table className="answer-table"><thead><tr>{tableRows[0]!.map((cell, cellIndex) => <th key={cellIndex}>{inline(cell, `th-${index}-${cellIndex}`)}</th>)}</tr></thead><tbody>{tableRows.slice(1).map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{inline(cell, `td-${index}-${rowIndex}-${cellIndex}`)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    if (rows[index]?.trim()) output.push(<React.Fragment key={`line-${index}`}>{inline(rows[index]!, `line-${index}`)}{index < rows.length - 1 ? <br/> : null}</React.Fragment>);
    else output.push(<br key={`blank-${index}`}/>);
    index++;
  }
  return output;
}

function semesterNumber(text: string): number | undefined {
  const value = text.toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const russian: Array<[number, RegExp]> = [
    [1, /перв(?:ый|ом)\s+семестр(?:е|а)?/], [2, /втор(?:ой|ом)\s+семестр(?:е|а)?/],
    [3, /трет(?:ий|ьем)\s+семестр(?:е|а)?/], [4, /четверт(?:ый|ом)\s+семестр(?:е|а)?/],
    [5, /пят(?:ый|ом)\s+семестр(?:е|а)?/], [6, /шест(?:ой|ом)\s+семестр(?:е|а)?/],
  ];
  const russianMatch = russian.find(([, pattern]) => pattern.test(value));
  if (russianMatch) return russianMatch[0];
  const patterns: Array<[number, RegExp]> = [
    [1, /\b(?:first|1st|one|1|erste|ersten)\s+semester\b/],
    [2, /\b(?:second|2nd|two|2|zweite|zweiten)\s+semester\b/],
    [3, /\b(?:third|3rd|three|3|dritte|dritten)\s+semester\b/],
    [4, /\b(?:fourth|4th|four|4|vierte|vierten)\s+semester\b/],
    [5, /\b(?:fifth|5th|five|5|fuenfte|fuenften)\s+semester\b/],
    [6, /\b(?:sixth|6th|six|6|sechste|sechsten)\s+semester\b/],
  ];
  return patterns.find(([, pattern]) => pattern.test(value))?.[0];
}

function isCurriculumIntent(text: string): boolean {
  return /curricul|study plan|course[s]? (?:should|do) i take|subjects? (?:should|do) i take|what about the (?:first|second|third|fourth|fifth|sixth|\d+)(?:st|nd|rd|th)? semester|\bsemester\b|\bECTS\b|pflichtfach|wahlfach|studienplan|studienverlauf|учебн.{0,10}план|какие предметы|предмет.{0,12}(?:брать|выбрать|нужно)|семестр/i.test(text);
}

function isOnlyProgrammeReply(text: string): boolean {
  return Boolean(recognizeProgramme(text)) && text.trim().split(/\s+/).length <= 6;
}

function responseLocale(text: string): "en" | "de" | "ru" {
  if (/[\u0400-\u04FF]/u.test(text)) return "ru";
  if (/\b(wie|wo|was|wann|bitte|studium|lehrveranstaltung|semester|noten|bitte)\b/i.test(text)) return "de";
  return "en";
}

function localized(text: string, question: string, de: string, ru: string) {
  const locale = responseLocale(question);
  return locale === "ru" ? ru : locale === "de" ? de : text;
}

function base64(bytes: Uint8Array) {
  let binary = "";
  const size = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += size) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + size)));
  return btoa(binary);
}

async function waitForTab(tabId: number, timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") return tab;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("The Campus page did not finish loading in time.");
}

async function sendPageMessage<T>(tabId: number, message: unknown): Promise<T> {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, message);
      if (response) return response as T;
    } catch { /* Content scripts may not be ready until the page reloads. */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The Campus page connection is not ready. Reload the tab after loading the extension.");
}

function App() {
  const [mode, setMode] = useState<Mode>("guide");
  const [token, setToken] = useState("");
  const [tokenDraft, setTokenDraft] = useState("");
  const [serverReady, setServerReady] = useState(false);
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(null);
  const [modelName, setModelName] = useState("gpt-6-luna");
  const [routes, setRoutes] = useState<Route[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [aiConsent, setAiConsent] = useState<boolean | null>(null);
  const [plannerInput, setPlannerInput] = useState<PlannerInput | null>(null);
  const [plannerRequest, setPlannerRequest] = useState("");
  const [collectedCourseRows, setCollectedCourseRows] = useState<Course[]>([]);
  const [collectedPassedIds, setCollectedPassedIds] = useState<string[]>([]);
  const [collectedPassedCourses, setCollectedPassedCourses] = useState<Array<{ courseId: string; title?: string }>>([]);
  const [collectedRegisteredIds, setCollectedRegisteredIds] = useState<string[]>([]);
  const [observedProgramme, setObservedProgramme] = useState("");
  const [studyStartYear, setStudyStartYear] = useState<number | undefined>();
  const [activeCurriculum, setActiveCurriculum] = useState<CurriculumResolutionReply | null>(null);
  const [useCurriculumPlanner, setUseCurriculumPlanner] = useState(false);
  const [collections, setCollections] = useState<Array<{ title: string; kind: string; rows: number; passed: number; warning: string }>>([]);
  const [curriculum, setCurriculum] = useState<CurriculumReply | null>(null);
  const [curriculumVersion, setCurriculumVersion] = useState("");
  const [schedule, setSchedule] = useState<PlanReply | null>(null);
  const [selectedOption, setSelectedOption] = useState(0);
  const [fileBusy, setFileBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const conversationRef = useRef<ConversationState>({});
  const historyRef = useRef<ConversationTurn[]>([]);
  const automationTabRef = useRef<number | null>(null);
  const profileCacheRef = useRef<ProfileCache | undefined>(undefined);
  const collectedCourseRowsRef = useRef<Course[]>([]);
  const collectedPassedIdsRef = useRef<string[]>([]);
  const collectedPassedCoursesRef = useRef<Array<{ courseId: string; title?: string }>>([]);
  const collectedRegisteredIdsRef = useRef<string[]>([]);

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, [messages, status, aiConsent, schedule, curriculum]);

  async function apiPost<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${API}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({})) as { error?: string; fallback?: string };
    if (!response.ok) throw new Error(payload.error || `The local service returned ${response.status}.`);
    return payload as T;
  }

  async function apiGet<T>(path: string): Promise<T> {
    const response = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`The local service returned ${response.status}.`);
    return response.json() as Promise<T>;
  }

  async function refreshCurriculumResolution(programme: string, year = studyStartYear, version = curriculumVersion) {
    if (!token || !serverReady || !programme) return;
    try {
      const response = await apiPost<CurriculumResolutionReply>("/api/curricula/resolve", { programme, ...(year ? { studyStartYear: year } : {}), ...(version.trim() ? { curriculumVersion: version.trim() } : {}) });
      setActiveCurriculum(response);
    } catch {
      setActiveCurriculum(null);
    }
  }

  async function checkServer(authToken?: string) {
    try {
      const response = await fetch(`${API}/api/health`, { headers: authToken ? { Authorization: `Bearer ${authToken}` } : {} });
      if (!response.ok) throw new Error();
      const health = await response.json() as { ok: boolean; apiKeyConfigured: boolean; model: string };
      setServerReady(Boolean(health.ok));
      setApiKeyConfigured(health.apiKeyConfigured);
      setModelName(health.model);
      if (authToken) {
        const routeResult = await apiGet<{ routes: Route[] }>("/api/knowledge/routes").catch(() => ({ routes: [] }));
        setRoutes(routeResult.routes);
      }
    } catch {
      setServerReady(false);
      setApiKeyConfigured(null);
    }
  }

  useEffect(() => { void (async () => {
    const saved = await chrome.storage.local.get(["pairingToken", "aiConsent", "campusChat", "conversationState", "aauProfileCache", "plannerContext"]);
    if (typeof saved.aiConsent === "boolean") setAiConsent(saved.aiConsent);
    const savedHistory = Array.isArray(saved.campusChat) ? (saved.campusChat as ChatMessage[]).filter((item) => item && (item.role === "user" || item.role === "assistant") && typeof item.text === "string").slice(-40) : [];
    if (savedHistory.length) {
      setMessages(savedHistory);
      historyRef.current = savedHistory.map(({ role, text }) => ({ role, text })).slice(-10);
    }
    const savedState = saved.conversationState && typeof saved.conversationState === "object" ? saved.conversationState as ConversationState : {};
    conversationRef.current = savedState;
    if (savedState.programme) setObservedProgramme(savedState.programme);
    if (savedState.curriculumVersion) setCurriculumVersion(savedState.curriculumVersion);
    const profile = saved.aauProfileCache as ProfileCache | undefined;
    if (profile && Date.now() - profile.cachedAt < 15 * 60_000) {
      profileCacheRef.current = profile;
      if (profile.programme) setObservedProgramme(profile.programme);
      if (profile.studyStartYear) setStudyStartYear(profile.studyStartYear);
      if (profile.curriculumVersion) setCurriculumVersion(profile.curriculumVersion);
    }
    const cachedPlanner = saved.plannerContext as { plannerInput?: PlannerInput; plannerRequest?: string; courses?: Course[]; passedIds?: string[]; passedCourses?: Array<{ courseId: string; title?: string }>; registeredIds?: string[] } | undefined;
    if (cachedPlanner) {
      if (cachedPlanner.plannerInput) setPlannerInput(cachedPlanner.plannerInput);
      if (cachedPlanner.plannerRequest) setPlannerRequest(cachedPlanner.plannerRequest);
      if (cachedPlanner.courses) { collectedCourseRowsRef.current = cachedPlanner.courses; setCollectedCourseRows(cachedPlanner.courses); }
      if (cachedPlanner.passedIds) { collectedPassedIdsRef.current = cachedPlanner.passedIds; setCollectedPassedIds(cachedPlanner.passedIds); }
      if (cachedPlanner.passedCourses) { collectedPassedCoursesRef.current = cachedPlanner.passedCourses; setCollectedPassedCourses(cachedPlanner.passedCourses); }
      if (cachedPlanner.registeredIds) { collectedRegisteredIdsRef.current = cachedPlanner.registeredIds; setCollectedRegisteredIds(cachedPlanner.registeredIds); }
    }
    const savedToken = saved.pairingToken as string | undefined;
    if (savedToken) { setToken(savedToken); await checkServer(savedToken); }
    else await checkServer();
  })(); }, []);

  async function saveToken() {
    const value = tokenDraft.trim();
    if (!value) return;
    await chrome.storage.local.set({ pairingToken: value });
    setToken(value);
    setTokenDraft("");
    await checkServer(value);
    setShowSettings(false);
  }

  async function clearLocalData() {
    await chrome.storage.local.remove(["pairingToken", "aiConsent", "campusChat", "conversationState", "aauProfileCache", "plannerContext"]);
    setToken("");
    setRoutes([]);
    setServerReady(false);
    setMessages([]);
    historyRef.current = [];
    conversationRef.current = {};
    setAiConsent(null);
    setPlannerInput(null);
    setUseCurriculumPlanner(false);
    setCollectedCourseRows([]);
    setCollectedPassedIds([]);
    setCollectedPassedCourses([]);
    setCollectedRegisteredIds([]);
    collectedCourseRowsRef.current = [];
    collectedPassedIdsRef.current = [];
    collectedPassedCoursesRef.current = [];
    collectedRegisteredIdsRef.current = [];
    profileCacheRef.current = undefined;
    setObservedProgramme("");
    setStudyStartYear(undefined);
    setActiveCurriculum(null);
    setCurriculumVersion("");
    setStatus("Saved local connection cleared.");
  }

  async function chooseAiConsent(value: boolean) {
    await chrome.storage.local.set({ aiConsent: value });
    setAiConsent(value);
  }

  function persistConversationState(next: ConversationState) {
    conversationRef.current = next;
    void chrome.storage.local.set({ conversationState: next });
  }

  function persistPlannerContext(next: { plannerInput?: PlannerInput; plannerRequest?: string; courses?: Course[]; passedIds?: string[]; passedCourses?: Array<{ courseId: string; title?: string }>; registeredIds?: string[] }) {
    void chrome.storage.local.set({ plannerContext: next });
  }

  function addMessage(message: ChatMessage) {
    const nextHistory = [...historyRef.current, { role: message.role, text: message.text }].slice(-10);
    historyRef.current = nextHistory;
    setMessages((items) => {
      const next = [...items, message].slice(-40);
      void chrome.storage.local.set({ campusChat: next });
      return next;
    });
  }

  async function answerGuide(question: string, programme = observedProgramme, resolvedQuestion?: string) {
    if (!token || !serverReady) { setShowSettings(true); setStatus("Connect the local Campus Copilot service first."); return; }
    setBusy(true);
    setStatus(/\p{Script=Cyrillic}/u.test(question) ? "Ищу ответ по материалам AAU…" : /\b(wie|wo|was|wann|bitte|studium)\b/i.test(question) ? "Ich suche in den AAU-Informationen…" : "Looking through AAU information…");
    try {
      const result = await apiPost<GuideReply>("/api/guide/answer", {
        question,
        ...(resolvedQuestion && resolvedQuestion !== question ? { resolvedQuestion } : {}),
        consentGiven: aiConsent === true,
        ...(programme ? { programme } : {}),
        ...(profileCacheRef.current?.studyStartYear || studyStartYear ? { studyStartYear: profileCacheRef.current?.studyStartYear || studyStartYear } : {}),
        ...((profileCacheRef.current?.curriculumVersion || curriculumVersion).trim() ? { curriculumVersion: (profileCacheRef.current?.curriculumVersion || curriculumVersion).trim() } : {}),
        history: historyRef.current.slice(0, -1),
        conversationState: conversationRef.current,
      });
      addMessage({ role: "assistant", text: result.answer, links: result.links, error: Boolean(result.error) });
    } catch (error) { addMessage({ role: "assistant", text: error instanceof Error ? error.message : "The guide could not answer right now.", error: true }); }
    finally { setBusy(false); setStatus(""); }
  }

  function mergeObservedCourses(input: PlannerInput, observed: Course[]): PlannerInput {
    const byId = new Map(observed.map((course) => [course.courseId, course]));
    return { ...input, courses: input.courses.map((course) => {
      const offering = byId.get(course.courseId);
      if (!offering || !offering.groups.length) return course;
      return { ...course, groups: offering.groups, source: offering.source || course.source };
    }) };
  }

  async function solvePlanner(input: PlannerInput, requestText: string, userPromptAlreadyAdded = true) {
    if (!token || !serverReady) { setShowSettings(true); setStatus("Connect the local Campus Copilot service first."); return; }
    const prepared: PlannerInput = {
      ...input,
      programme: input.programme || conversationRef.current.programme || observedProgramme || undefined,
      courses: mergeObservedCourses(input, collectedCourseRowsRef.current).courses,
      passedCourseIds: [...new Set([...(input.passedCourseIds || []), ...collectedPassedIdsRef.current])],
      passedCourses: [...new Map([...(input.passedCourses || []), ...collectedPassedCoursesRef.current].map((course) => [course.courseId, course])).values()],
      registeredCourseIds: [...new Set([...(input.registeredCourseIds || []), ...collectedRegisteredIdsRef.current])],
    };
    setPlannerInput(prepared);
    setPlannerRequest(requestText);
    persistPlannerContext({ plannerInput: prepared, plannerRequest: requestText, courses: collectedCourseRowsRef.current, passedIds: collectedPassedIdsRef.current, passedCourses: collectedPassedCoursesRef.current, registeredIds: collectedRegisteredIdsRef.current });
    setBusy(true);
    setStatus(localized("Checking course requirements and timetable conflicts locally…", requestText, "Ich prüfe Voraussetzungen und Stundenplankonflikte lokal…", "Локально проверяю требования и конфликты расписания…"));
    try {
      const result = await apiPost<PlanReply>("/api/planner/solve", { input: prepared, requestText: requestText || "Plan for 30 ECTS" });
      setSchedule(result);
      setSelectedOption(0);
      const summary = result.result.status === "ok" ? `${result.result.solutions[0]?.totalEcts || 0} ECTS; ${result.result.solutions[0]?.weekdaysOnCampus.length || 0} campus days` : "no valid timetable found";
      persistConversationState({ ...conversationRef.current, plannerActive: true, scheduleSummary: summary });
      if (!userPromptAlreadyAdded) addMessage({ role: "user", text: requestText || "Plan my semester", mode: "planner" });
      const answer = result.result.status === "ok"
        ? localized(`I prepared ${result.result.solutions.length} timetable option${result.result.solutions.length === 1 ? "" : "s"} from the collected academic data. Review the notes and check the course pages before registering.`, requestText, `Ich habe ${result.result.solutions.length} Stundenplanoption${result.result.solutions.length === 1 ? "" : "en"} aus den gelesenen Studiendaten erstellt. Prüfe die Hinweise und Kursseiten vor der Anmeldung.`, `Я подготовил(а) ${result.result.solutions.length} вариант(а) расписания по собранным учебным данным. Проверьте примечания и страницы курсов перед записью.`)
        : localized("I could not find a valid schedule from the collected offerings and preferences.", requestText, "Mit den gelesenen Lehrveranstaltungen und deinen Vorgaben ließ sich kein gültiger Stundenplan erstellen.", "По собранным курсам и вашим условиям не удалось составить подходящее расписание.");
      addMessage({ role: "assistant", text: answer, planReply: result, schedule: result.result, error: result.result.status !== "ok" });
    } catch (error) { addMessage({ role: "assistant", text: error instanceof Error ? error.message : "The planner could not solve this data set.", error: true }); }
    finally { setBusy(false); setStatus(""); }
  }

  function plannerNeedsData(prompt: string) {
    setPlannerRequest(prompt);
    const programme = observedProgramme || "a supported AAU programme";
    const help = !observedProgramme
      ? localized("I tried to read Meine Visitenkarte automatically, but could not access a signed-in profile. Sign in to Campus or tell me your programme once.", prompt, "Ich konnte Meine Visitenkarte nicht automatisch lesen. Melde dich in Campus an oder nenne dein Studienprogramm einmal.", "Не удалось автоматически прочитать Meine Visitenkarte. Войдите в Campus или один раз назовите программу обучения.")
      : activeCurriculum?.resolution.status === "ambiguous"
        ? "The local files contain multiple versions. Provide the applicable curriculum version or make sure your study-start year is available in Meine Visitenkarte."
        : activeCurriculum?.resolution.status === "not-found"
          ? "Add its official PDF under knowledge/curricula/ and run pnpm curricula:index."
          : !collectedCourseRows.length
            ? "Open LV Anmeldung and choose Read this page so I can collect the current real groups and class times. The curriculum PDF does not contain timetable data."
            : "Read the results page or confirm your completed course IDs in the profile before planning.";
    addMessage({ role: "assistant", text: localized(`I recognized ${programme}. ${help} The curriculum and live course offerings are separate inputs; I won't invent class times.`, prompt, `Ich habe ${programme} erkannt. ${help} Curriculum und aktuelles Lehrangebot bleiben getrennte Quellen; ich erfinde keine Zeiten.`, `Определена программа ${programme}. ${help} Учебный план и актуальные предложения курсов — разные источники; выдумывать расписание я не буду.`) });
  }

  async function prepareAndSolveFromCurriculum(requestText: string, programme = conversationRef.current.programme || observedProgramme) {
    if (!programme) { plannerNeedsData(requestText); return; }
    if (!token || !serverReady) { setShowSettings(true); setStatus("Connect the local Campus Copilot service first."); return; }
    setBusy(true);
    setStatus(localized("Loading the matching local curriculum and current course data…", requestText, "Ich lade das passende lokale Curriculum und aktuelle Kursdaten…", "Загружаю подходящий локальный учебный план и текущие данные о курсах…"));
    try {
      const plannerRequestBody = () => ({
        programme,
        ...(profileCacheRef.current?.studyStartYear || studyStartYear ? { studyStartYear: profileCacheRef.current?.studyStartYear || studyStartYear } : {}),
        ...((profileCacheRef.current?.curriculumVersion || curriculumVersion).trim() ? { curriculumVersion: (profileCacheRef.current?.curriculumVersion || curriculumVersion).trim() } : {}),
        requestText,
        passedCourseIds: collectedPassedIdsRef.current,
        passedCourses: collectedPassedCoursesRef.current,
        registeredCourseIds: collectedRegisteredIdsRef.current,
        offerings: collectedCourseRowsRef.current,
      });
      let prepared = await apiPost<CurriculumPlanReply>("/api/planner/from-curriculum", plannerRequestBody());
      const detailTargets = [...new Map(prepared.input.courses.filter((course) => course.courseUrl && !course.groups.some((group) => group.sessions.length)).map((course) => [course.courseUrl!, course])).values()].slice(0, 12);
      if (detailTargets.length) {
        setStatus(localized(`Reading ${detailTargets.length} linked course detail page${detailTargets.length === 1 ? "" : "s"} for current groups and times…`, requestText, `Ich lese ${detailTargets.length} verlinkte Kursdetailseite${detailTargets.length === 1 ? "" : "n"} zu aktuellen Gruppen und Zeiten…`, `Читаю ${detailTargets.length} страниц с деталями курсов, чтобы найти актуальные группы и время…`));
        for (const course of detailTargets) {
          try {
            const tabId = await navigateAutomationUrl(course.courseUrl!);
            await collectCurrentPage(tabId, true, course);
          } catch (error) {
            setCollections((items) => [...items, { title: course.title, kind: "detail-not-read", rows: 0, passed: 0, warning: error instanceof Error ? error.message : "Could not read linked course details." }].slice(-6));
          }
        }
        prepared = await apiPost<CurriculumPlanReply>("/api/planner/from-curriculum", plannerRequestBody());
      }
      setActiveCurriculum({ resolution: prepared.applicability, selectedSummary: { sourceFilename: prepared.source.filename, pageCount: prepared.source.pageCount, programmeName: prepared.source.programmeName, programmeCode: prepared.source.programmeCode, curriculumVersion: prepared.source.curriculumVersion, effectiveDate: prepared.source.effectiveDate, degreeEcts: prepared.source.degreeEcts, courseCandidateCount: prepared.source.courseCandidateCount, hasMajorMinorStructure: prepared.source.hasMajorMinorStructure, officialUrl: prepared.source.officialUrl } });
      setPlannerInput(prepared.input);
      persistPlannerContext({ plannerInput: prepared.input, plannerRequest: requestText, courses: collectedCourseRowsRef.current, passedIds: collectedPassedIdsRef.current, passedCourses: collectedPassedCoursesRef.current, registeredIds: collectedRegisteredIdsRef.current });
      setUseCurriculumPlanner(true);
      const hasLiveSchedule = prepared.input.courses.some((course) => course.groups.some((group) => group.sessions.length > 0));
      if (!hasLiveSchedule) {
        const semester = semesterNumber(requestText) || conversationRef.current.targetSemester || conversationRef.current.currentSemester;
        if (semester) {
          const preliminaryQuestion = `${requestText}\nGive a preliminary academic course recommendation for semester ${semester} from the local curriculum. The read-only Campus check found no usable live offering groups or class times, so clearly say no real timetable is available.`;
          await answerGuide(requestText, programme, preliminaryQuestion);
        } else {
          addMessage({ role: "assistant", text: localized("I checked the current Campus course pages, but they did not provide usable groups and times. I can still prepare the curriculum-based academic plan; which recommended semester should I use?", requestText, "Ich habe die aktuellen Campus-Kursseiten geprüft, aber keine nutzbaren Gruppen und Zeiten gefunden. Ich kann dennoch einen vorläufigen Studienplan aus dem Curriculum erstellen. Für welches empfohlene Semester?", "Я проверил(а) текущие страницы курсов Campus, но не нашёл(ла) пригодных групп и времени. Могу подготовить предварительный академический план по учебному плану. Для какого рекомендуемого семестра?" ) });
        }
        return;
      }
      await solvePlanner(prepared.input, requestText);
    } catch (error) {
      addMessage({ role: "assistant", text: error instanceof Error ? error.message : "Could not prepare the curriculum-based plan.", error: true });
    } finally { setBusy(false); setStatus(""); }
  }

  async function submitPrompt(raw = draft) {
    const question = raw.trim();
    if (!question || busy) return;
    if (aiConsent === null) { setStatus("Choose whether to enable conversational AI or keep answers on this computer."); return; }
    setDraft("");
    const mentionedProgramme = recognizeProgramme(question)?.name;
    const previousState = conversationRef.current;
    const programmeReply = Boolean(mentionedProgramme && isOnlyProgrammeReply(question) && previousState.lastUnresolvedQuestion);
    const resolvedQuestion = programmeReply ? previousState.lastUnresolvedQuestion! : question;
    let activeProgramme = mentionedProgramme || previousState.programme || observedProgramme;
    const inferred = classifyMode(question);
    const selected: Mode = inferred === "planner" ? "planner" : "guide";
    const requestedSemester = semesterNumber(question) || (programmeReply ? semesterNumber(resolvedQuestion) : undefined);
    const currentSemester = /\b(?:i am|i'm|currently|im|ich bin|studiere im|я учусь на|я на)\b/i.test(question) ? requestedSemester : previousState.currentSemester;
    let nextState: ConversationState = {
      ...previousState,
      ...(mentionedProgramme ? { programme: mentionedProgramme } : activeProgramme ? { programme: activeProgramme } : {}),
      ...(curriculumVersion.trim() ? { curriculumVersion: curriculumVersion.trim() } : {}),
      ...(currentSemester ? { currentSemester } : {}),
      ...(requestedSemester ? { targetSemester: requestedSemester } : {}),
      ...(selected === "planner" ? { plannerActive: true, academicPreferences: [...new Set([...(previousState.academicPreferences || []), question])].slice(-12) } : {}),
      ...(programmeReply ? { lastUnresolvedQuestion: undefined } : {}),
    };
    if (mentionedProgramme) {
      setObservedProgramme(mentionedProgramme);
      if (mentionedProgramme !== observedProgramme) {
        setCurriculumVersion("");
        nextState = { ...nextState, curriculumVersion: undefined };
        void refreshCurriculumResolution(mentionedProgramme, studyStartYear, "");
      }
    }
    if (selected !== "planner" && /^(?:hi|hello|hey|привет|здравствуйте|добрый день|hallo|guten tag)[!. ]*$/i.test(question)) {
      nextState = { ...nextState, lastUnresolvedQuestion: undefined };
    }
    if (selected !== "planner") nextState = { ...nextState, plannerActive: false, scheduleSummary: undefined };
    persistConversationState(nextState);
    setMode(selected);
    addMessage({ role: "user", text: question, mode: selected });

    if (selected === "guide") {
      if (isCurriculumIntent(resolvedQuestion)) {
        const profile = await ensureProfileContext();
        activeProgramme = activeProgramme || profile?.programme || observedProgramme || "";
        if (activeProgramme) persistConversationState({ ...conversationRef.current, programme: activeProgramme, ...(profile?.programme === activeProgramme && profile.curriculumVersion ? { curriculumVersion: profile.curriculumVersion } : {}) });
        else persistConversationState({ ...conversationRef.current, lastUnresolvedQuestion: resolvedQuestion });
      } else if (programmeReply && activeProgramme) {
        persistConversationState({ ...conversationRef.current, programme: activeProgramme, lastUnresolvedQuestion: undefined });
      }
      await answerGuide(question, activeProgramme, resolvedQuestion);
      return;
    }

    if (plannerInput && previousState.plannerActive) {
      await solvePlanner(plannerInput, question);
      return;
    }
    setBusy(true);
    setStatus(localized("Reading your AAU profile and course pages…", question, "Ich lese dein AAU-Profil und die Kursseiten…", "Читаю профиль AAU и страницы курсов…"));
    try {
      await collectPlannerCampusData(activeProgramme || undefined);
      activeProgramme = observedProgramme || conversationRef.current.programme || activeProgramme || "";
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not read your AAU profile.";
      addMessage({ role: "assistant", text: localized(message, question, `Ich konnte die Studiendaten nicht automatisch lesen: ${message}`, `Не удалось автоматически прочитать учебные данные: ${message}`), error: true });
      setBusy(false);
      setStatus("");
      return;
    }
    setBusy(false);
    setStatus("");
    if (activeProgramme) await prepareAndSolveFromCurriculum(question, activeProgramme);
    else plannerNeedsData(question);
  }

  async function activeCampusTab(): Promise<chrome.tabs.Tab | undefined> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id && isCampusUrl(tab.url) ? tab : undefined;
  }

  async function openRoute(routeId: string) {
    const route = routes.find((candidate) => candidate.id === routeId);
    if (!route) { setStatus("The local route list is unavailable. Reconnect the service."); return; }
    setBusy(true);
    setStatus(`Opening ${route.label}…`);
    try {
      let tab = await activeCampusTab();
      if (!tab?.id) tab = await chrome.tabs.create({ url: "https://campus.aau.at/", active: true });
      if (!tab.id) throw new Error("Chrome did not provide a tab to open the page.");
      if (route.url && route.verified && isCampusUrl(route.url)) {
        await chrome.tabs.update(tab.id, { url: route.url, active: true });
        await waitForTab(tab.id);
      } else {
        let resolved: { ok: boolean; url?: string; error?: string } = { ok: false };
        try { resolved = await sendPageMessage(tab.id, { type: "CAMPUS_COPILOT_FIND_ROUTE", request: { aliases: [route.label, ...route.aliases] } }); } catch { /* Try the known portal entry point once. */ }
        if (!resolved.ok || !resolved.url) {
          await chrome.tabs.update(tab.id, { url: "https://campus.aau.at/", active: true });
          await waitForTab(tab.id);
          resolved = await sendPageMessage(tab.id, { type: "CAMPUS_COPILOT_FIND_ROUTE", request: { aliases: [route.label, ...route.aliases] } });
        }
        if (!resolved.ok || !resolved.url || !isCampusUrl(resolved.url)) throw new Error(resolved.error || `Could not find ${route.label} on the current portal page.`);
        await chrome.tabs.update(tab.id, { url: resolved.url, active: true });
        await waitForTab(tab.id);
      }
      setStatus(`${route.label} opened. Choose “Read this page” when you want to collect its data.`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not open the Campus page."); }
    finally { setBusy(false); }
  }

  async function collectCurrentPage(tabId?: number, quiet = false, fallbackCourse?: Course): Promise<CollectionReply | undefined> {
    if (!quiet) { setBusy(true); setStatus("Reading the visible Campus page locally…"); }
    try {
      const tab = tabId ? await chrome.tabs.get(tabId) : await activeCampusTab();
      if (!tab?.id) throw new Error("Open an AAU Campus page in the active tab first.");
      const read = await sendPageMessage<PageRead>(tab.id, { type: "CAMPUS_COPILOT_READ_PLANNER" });
      if (!read.ok || !read.page) throw new Error(read.error || "Could not read the current Campus page.");
      const page = read.page;
      if (page.loginRequired) throw new Error("Please sign in through AAU's normal page, then collect it again.");
      if (page.sensitivePage) {
        setCollections((items) => [...items, { title: page.title, kind: page.kind, rows: 0, passed: 0, warning: "Credential page detected; its content was not collected." }].slice(-6));
        if (!quiet) setStatus("This page contains Wi-Fi credentials. Nothing from it was collected.");
        return undefined;
      }
      if (page.kind === "profile") {
        const profileProgramme = page.programme ? recognizeProgramme(page.programme)?.name || page.programme : undefined;
        if (profileProgramme) setObservedProgramme(profileProgramme);
        if (page.studyStartYear) setStudyStartYear(page.studyStartYear);
        if (page.curriculumVersion) setCurriculumVersion(page.curriculumVersion);
        const profile: ProfileCache = { ...(profileProgramme ? { programme: profileProgramme } : {}), ...(page.studyStartYear ? { studyStartYear: page.studyStartYear } : {}), ...(page.curriculumVersion ? { curriculumVersion: page.curriculumVersion } : {}), cachedAt: Date.now() };
        profileCacheRef.current = profile;
        if (profileProgramme) {
          await chrome.storage.local.set({ aauProfileCache: profile });
          persistConversationState({ ...conversationRef.current, programme: profileProgramme, ...(page.curriculumVersion ? { curriculumVersion: page.curriculumVersion } : {}) });
        }
        if (profileProgramme && token && serverReady) await refreshCurriculumResolution(profileProgramme, page.studyStartYear, page.curriculumVersion);
      }
      if (!token || !serverReady) { setShowSettings(true); throw new Error("Connect the local service to parse the page tables."); }
      const eligibleTables = page.kind === "course-offerings" || page.kind === "academic-results" || page.kind === "registered-courses" || Boolean(fallbackCourse);
      const result = await apiPost<CollectionReply>("/api/planner/collect", { page: { url: page.url, title: page.title, kind: page.kind, sensitivePage: page.sensitivePage, observedAt: page.observedAt, tables: eligibleTables ? page.tables : [], courseLinks: eligibleTables ? page.courseLinks || [] : [], ...(fallbackCourse?.courseUrl ? { fallbackCourse: { courseId: fallbackCourse.courseId, title: fallbackCourse.title, ...(fallbackCourse.courseType ? { courseType: fallbackCourse.courseType } : {}), ects: fallbackCourse.ects, courseUrl: fallbackCourse.courseUrl } } : {}) } });
      if (result.courses.length) {
        const mergedCourseRows = [...new Map([...collectedCourseRowsRef.current, ...result.courses].map((course) => [course.courseId, course])).values()].slice(0, 150);
        collectedCourseRowsRef.current = mergedCourseRows;
        setCollectedCourseRows(mergedCourseRows);
        persistPlannerContext({ plannerInput: plannerInput || undefined, plannerRequest, courses: mergedCourseRows, passedIds: collectedPassedIdsRef.current, passedCourses: collectedPassedCoursesRef.current, registeredIds: collectedRegisteredIdsRef.current });
        if (plannerInput) setPlannerInput(mergeObservedCourses(plannerInput, result.courses));
      }
      const passed = result.progress.passedCourseIds;
      const passedRows = result.progress.passedCourses;
      if (passed.length) {
        const nextPassed = [...new Set([...collectedPassedIdsRef.current, ...passed])];
        collectedPassedIdsRef.current = nextPassed;
        setCollectedPassedIds(nextPassed);
        persistPlannerContext({ plannerInput: plannerInput || undefined, plannerRequest, courses: collectedCourseRowsRef.current, passedIds: nextPassed, passedCourses: collectedPassedCoursesRef.current, registeredIds: collectedRegisteredIdsRef.current });
        if (plannerInput) setPlannerInput((existing) => existing ? { ...existing, passedCourseIds: [...new Set([...(existing.passedCourseIds || []), ...passed])] } : existing);
      }
      if (passedRows.length) {
        const nextPassedRows = [...new Map([...collectedPassedCoursesRef.current, ...passedRows].map((course) => [course.courseId, course])).values()];
        collectedPassedCoursesRef.current = nextPassedRows;
        setCollectedPassedCourses(nextPassedRows);
        persistPlannerContext({ plannerInput: plannerInput || undefined, plannerRequest, courses: collectedCourseRowsRef.current, passedIds: collectedPassedIdsRef.current, passedCourses: nextPassedRows, registeredIds: collectedRegisteredIdsRef.current });
        if (plannerInput) setPlannerInput((existing) => existing ? { ...existing, passedCourses: [...new Map([...(existing.passedCourses || []), ...passedRows].map((course) => [course.courseId, course])).values()] } : existing);
      }
      const registered = result.registeredCourseIds;
      if (registered.length) {
        const nextRegistered = [...new Set([...collectedRegisteredIdsRef.current, ...registered])];
        collectedRegisteredIdsRef.current = nextRegistered;
        setCollectedRegisteredIds(nextRegistered);
        persistPlannerContext({ plannerInput: plannerInput || undefined, plannerRequest, courses: collectedCourseRowsRef.current, passedIds: collectedPassedIdsRef.current, passedCourses: collectedPassedCoursesRef.current, registeredIds: nextRegistered });
        if (plannerInput) setPlannerInput((existing) => existing ? { ...existing, registeredCourseIds: [...new Set([...(existing.registeredCourseIds || []), ...registered])] } : existing);
      }
      const warning = result.pageKind === "academic-results" ? result.progress.warnings[0] : result.pageKind === "course-offerings" ? result.warnings[0] : "Read-only page summary collected.";
      setCollections((items) => [...items, { title: result.pageTitle, kind: result.pageKind, rows: result.recognizedRows, passed: passed.length, warning }].slice(-6));
      if (!quiet) setStatus(result.recognizedRows || passed.length || registered.length ? `Collected ${result.recognizedRows} offering rows, ${passed.length} positively marked course IDs, and ${registered.length} registered course IDs.` : `${result.pageTitle} read. ${warning}`);
      return result;
    } catch (error) {
      if (quiet) throw error;
      setStatus(error instanceof Error ? error.message : "Could not collect this Campus page.");
      return undefined;
    }
    finally { if (!quiet) setBusy(false); }
  }

  async function automationTab(): Promise<chrome.tabs.Tab> {
    if (automationTabRef.current !== null) {
      try { return await chrome.tabs.get(automationTabRef.current); } catch { automationTabRef.current = null; }
    }
    const tab = await chrome.tabs.create({ url: "https://campus.aau.at/sp/ctl/visitenkarte", active: false });
    if (!tab.id) throw new Error("Could not open the AAU profile in a background tab.");
    automationTabRef.current = tab.id;
    await waitForTab(tab.id);
    return tab;
  }

  async function ensureProfileContext(forceRefresh = false): Promise<ProfileCache | undefined> {
    const saved = await chrome.storage.local.get("aauProfileCache");
    const cached = saved.aauProfileCache as ProfileCache | undefined;
    if (!forceRefresh && cached?.programme && Date.now() - cached.cachedAt < 15 * 60_000) {
      profileCacheRef.current = cached;
      setObservedProgramme(cached.programme);
      setStudyStartYear(cached.studyStartYear);
      if (cached.curriculumVersion) setCurriculumVersion(cached.curriculumVersion);
      return cached;
    }
    try {
      const tab = await automationTab();
      if (!tab.id) return undefined;
      if (!/\/sp\/ctl\/visitenkarte/i.test(tab.url || "")) {
        await chrome.tabs.update(tab.id, { url: "https://campus.aau.at/sp/ctl/visitenkarte" });
        await waitForTab(tab.id);
      }
      const read = await sendPageMessage<PageRead>(tab.id, { type: "CAMPUS_COPILOT_READ_PLANNER" });
      if (!read.ok || !read.page || read.page.loginRequired || read.page.kind !== "profile") {
        await chrome.storage.local.remove("aauProfileCache");
        profileCacheRef.current = undefined;
        setObservedProgramme("");
        setStudyStartYear(undefined);
        setCurriculumVersion("");
        return undefined;
      }
      const programmeLabel = read.page.programme;
      const programme = programmeLabel ? recognizeProgramme(programmeLabel)?.name : undefined;
      if (!programme) {
        await chrome.storage.local.remove("aauProfileCache");
        profileCacheRef.current = undefined;
        setObservedProgramme("");
        setStudyStartYear(undefined);
        setCurriculumVersion("");
        return undefined;
      }
      const result: ProfileCache = { programme, ...(read.page.studyStartYear ? { studyStartYear: read.page.studyStartYear } : {}), ...(read.page.curriculumVersion ? { curriculumVersion: read.page.curriculumVersion } : {}), cachedAt: Date.now() };
      await chrome.storage.local.set({ aauProfileCache: result });
      profileCacheRef.current = result;
      setObservedProgramme(result.programme!);
      setStudyStartYear(result.studyStartYear);
      if (result.curriculumVersion) setCurriculumVersion(result.curriculumVersion);
      persistConversationState({ ...conversationRef.current, programme: result.programme, ...(result.curriculumVersion ? { curriculumVersion: result.curriculumVersion } : {}) });
      if (token && serverReady) await refreshCurriculumResolution(result.programme!, result.studyStartYear, result.curriculumVersion || "");
      return result;
    } catch {
      return undefined;
    }
  }

  async function navigateAutomationTab(routeId: string): Promise<number> {
    const route = routes.find((item) => item.id === routeId) || (await apiGet<{ routes: Route[] }>("/api/knowledge/routes")).routes.find((item) => item.id === routeId);
    if (!route) throw new Error(`The known AAU route ${routeId} is unavailable.`);
    const tab = await automationTab();
    if (!tab.id) throw new Error("The AAU read-only tab is unavailable.");
    if (route.url && route.verified && isCampusUrl(route.url)) {
      if (tab.url !== route.url) {
        await chrome.tabs.update(tab.id, { url: route.url });
        await waitForTab(tab.id);
      }
      return tab.id;
    }
    await chrome.tabs.update(tab.id, { url: "https://campus.aau.at/" });
    await waitForTab(tab.id);
    const resolved = await sendPageMessage<{ ok: boolean; url?: string; error?: string }>(tab.id, { type: "CAMPUS_COPILOT_FIND_ROUTE", request: { aliases: [route.label, ...route.aliases] } });
    if (!resolved.ok || !resolved.url || !isCampusUrl(resolved.url)) throw new Error(resolved.error || `Could not locate ${route.label} in the Campus menu.`);
    await chrome.tabs.update(tab.id, { url: resolved.url });
    await waitForTab(tab.id);
    return tab.id;
  }

  async function navigateAutomationUrl(value: string): Promise<number> {
    if (!isCampusUrl(value)) throw new Error("Only an official Campus course detail page can be opened.");
    const tab = await automationTab();
    if (!tab.id) throw new Error("The AAU read-only tab is unavailable.");
    if (tab.url !== value) {
      await chrome.tabs.update(tab.id, { url: value });
      await waitForTab(tab.id);
    }
    return tab.id;
  }

  async function collectPlannerCampusData(knownProgramme?: string) {
    const profile = await ensureProfileContext();
    const programme = knownProgramme || profile?.programme || observedProgramme || conversationRef.current.programme;
    if (!programme) throw new Error("I could not read your programme from Meine Visitenkarte. Sign in to Campus or tell me the programme once.");
    for (const routeId of ["results", "registration", "my-lvs"]) {
      try {
        const tabId = await navigateAutomationTab(routeId);
        await collectCurrentPage(tabId, true);
      } catch (error) {
        const route = routes.find((item) => item.id === routeId);
        setCollections((items) => [...items, { title: route?.label || routeId, kind: "not-read", rows: 0, passed: 0, warning: error instanceof Error ? error.message : "Could not read this Campus route." }].slice(-6));
      }
    }
  }

  async function importPlannerFile(file?: File) {
    if (!file) return;
    setFileBusy(true);
    try {
      const parsed = JSON.parse(await file.text()) as PlannerInput;
      if (!Array.isArray(parsed.courses)) throw new Error("The planner JSON must include a courses array.");
      const combined: PlannerInput = {
        ...parsed,
        schemaVersion: 1,
        programme: parsed.programme || observedProgramme || undefined,
        passedCourseIds: [...new Set([...(parsed.passedCourseIds || []), ...collectedPassedIds])],
        passedCourses: [...new Map([...(parsed.passedCourses || []), ...collectedPassedCourses].map((course) => [course.courseId, course])).values()],
        registeredCourseIds: [...new Set([...(parsed.registeredCourseIds || []), ...collectedRegisteredIds])],
      };
      setPlannerInput(combined);
      setUseCurriculumPlanner(false);
      if (combined.curriculumVersion) setCurriculumVersion(combined.curriculumVersion);
      setSchedule(null);
      if (plannerRequest || combined.courses.length) await solvePlanner(combined, plannerRequest || "Plan for 30 ECTS", false);
      else addMessage({ role: "assistant", text: `Loaded ${combined.courses.length} course components. Add a planning request to solve the schedule.` });
    } catch (error) { addMessage({ role: "assistant", text: error instanceof Error ? error.message : "Could not load that planner file.", error: true }); }
    finally { setFileBusy(false); if (fileInputRef.current) fileInputRef.current.value = ""; }
  }

  async function importCurriculumPdf(file?: File) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setStatus("The PDF limit is 10 MB."); return; }
    if (!token || !serverReady) { setShowSettings(true); setStatus("Connect the local service before importing a curriculum PDF."); return; }
    setFileBusy(true);
    setStatus("Extracting text from the local PDF…");
    try {
      const encoded = base64(new Uint8Array(await file.arrayBuffer()));
      const result = await apiPost<CurriculumReply>("/api/curriculum/extract", { filename: file.name, programme: plannerInput?.programme || observedProgramme || undefined, curriculumVersion: curriculumVersion || plannerInput?.curriculumVersion || undefined, pdfBase64: encoded });
      setCurriculum(result);
      addMessage({ role: "assistant", text: `Read ${result.pages} PDF page${result.pages === 1 ? "" : "s"} locally and found ${result.candidates.length} review candidate${result.candidates.length === 1 ? "" : "s"}${result.cacheHit ? " (from local cache)" : ""}. These rows are not verified curriculum requirements and were not sent to OpenAI.` });
    } catch (error) { addMessage({ role: "assistant", text: error instanceof Error ? error.message : "Could not extract this PDF.", error: true }); }
    finally { setFileBusy(false); setStatus(""); if (pdfInputRef.current) pdfInputRef.current.value = ""; }
  }

  function downloadCurriculumText() {
    if (!curriculum) return;
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(new Blob([curriculum.text], { type: "text/plain;charset=utf-8" }));
    anchor.download = "campus-copilot-curriculum-extracted.txt";
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  }

  function handleSubmit(event: React.FormEvent) { event.preventDefault(); void submitPrompt(); }

  const currentStarters = mode === "guide" ? GUIDE_STARTERS : PLANNER_STARTERS;

  return <main className="shell">
    <header className="topbar">
      <div className="brand-mark"><span>c</span><i /></div>
      <div className="brand-copy"><strong>campus copilot</strong><span>Your AAU companion</span></div>
      <button className="icon-button" aria-label="Settings" title="Settings" onClick={() => setShowSettings((value) => !value)}>•••</button>
    </header>

    <nav className="mode-switch" aria-label="Campus Copilot mode">
      <button className={mode === "guide" ? "selected" : ""} onClick={() => setMode("guide")}><span>◎</span> Student Guide</button>
      <button className={mode === "planner" ? "selected" : ""} onClick={() => setMode("planner")}><span>▦</span> Semester Planner</button>
    </nav>

    {showSettings && <section className="settings-card">
      <div className="settings-title"><div><strong>Local connection</strong><span>Your API key stays on this computer.</span></div><button className="subtle-button" onClick={() => setShowSettings(false)} aria-label="Close settings">×</button></div>
      <label className="field-label" htmlFor="pairing-token">Pairing token from the local service</label>
      <div className="pair-row"><input id="pairing-token" type="password" value={tokenDraft} onChange={(event) => setTokenDraft(event.target.value)} placeholder={token ? "Token saved" : "Paste local pairing token"} autoComplete="off"/><button className="mini-button" onClick={() => void saveToken()}>Connect</button></div>
      <div className="settings-status"><span className={`status-dot ${serverReady ? "online" : ""}`} />{serverReady ? "Local service connected" : "Start the local service, then connect"}</div>
      {serverReady && <div className="diagnostics"><strong>Conversational AI</strong><span>{modelName} · {apiKeyConfigured ? "API key configured" : "API key not configured; local answers remain available"}</span><span>{aiConsent === true ? "OpenAI processing is enabled for chat context and relevant AAU facts." : "OpenAI processing is off; answers stay on this computer."}</span><button className="text-button" onClick={() => aiConsent === true ? void chooseAiConsent(false) : setAiConsent(null)}>{aiConsent === true ? "Withdraw AI consent" : "Review AI data choice"}</button></div>}
      <button className="text-button danger" onClick={() => void clearLocalData()}>Clear all local data</button>
    </section>}

    {!serverReady && <div className="connect-nudge"><div className="nudge-icon">↗</div><div><strong>Connect Campus Copilot</strong><p>Start the local service and add its pairing token in settings. The guide and planner work locally.</p></div><button onClick={() => setShowSettings(true)}>Set up</button></div>}
    {serverReady && apiKeyConfigured === false && <div className="notice">The local AAU guide and schedule optimizer are ready. Conversational AI needs a configured API key.</div>}

    {aiConsent === null && <section className="consent-card" aria-label="Conversational AI data choice">
      <div className="consent-heading"><span>◎</span><div><strong>Choose how Campus Copilot answers</strong><p>If you enable AI, your current message, up to 10 recent chat messages, and relevant AAU guide or curriculum facts may be sent to OpenAI using {modelName}. Your programme, curriculum version, semester and planning preferences may be included when relevant. Live portal tables, grades, login details and Wi-Fi credentials stay on this computer. You can withdraw consent in Settings at any time.</p></div></div>
      <div className="consent-actions"><button className="decline-button" onClick={() => void chooseAiConsent(false)}>Keep answers local</button><button className="approve-button" onClick={() => void chooseAiConsent(true)}>Enable conversational AI</button></div>
    </section>}

    <section className="conversation" ref={scrollRef} aria-live="polite">
      {messages.length === 0 && <div className="welcome">
        <div className="welcome-orb"><span>{mode === "guide" ? "◎" : "▦"}</span></div>
        <p className="eyebrow">{mode === "guide" ? "STUDENT GUIDE" : "SMART SEMESTER PLANNER"}</p>
        <h1>{mode === "guide" ? <>AAU, made<br/>easier to navigate.</> : <>Build a semester<br/>that fits.</>}</h1>
        <p className="welcome-caption">{mode === "guide" ? "Get clear directions with the original German Campus labels, in your language." : "Use verified course data, real groups, and your hard and soft preferences."}</p>
        <div className="starter-grid">
          {currentStarters.map((starter, index) => <button key={starter} className="starter" onClick={() => void submitPrompt(starter)}><span>{mode === "guide" ? ["✦", "⌁", "✓", "→", "▤", "Aa"][index] : ["◷", "✓", "＋", "◎"][index]}</span>{starter}<i>→</i></button>)}
        </div>
      </div>}
      {messages.map((message, index) => <div key={`${index}-${message.role}`} className={`message-row ${message.role}`}>
        {message.role === "assistant" && <div className="assistant-avatar">c</div>}
        <div className={`bubble ${message.error ? "error-bubble" : ""}`}>
          {message.text && <div className="message-text">{renderText(message.text)}</div>}
          {message.links?.length ? <div className="answer-links">{message.links.map((link) => <a key={`${link.label}-${link.url}`} href={link.url} target="_blank" rel="noreferrer">Open {link.label} ↗</a>)}</div> : null}
          {message.schedule && <ScheduleCard result={message.schedule} preliminary={message.planReply?.preliminary ?? false} metadata={message.planReply} input={plannerInput} selected={selectedOption} onSelect={setSelectedOption} />}
        </div>
      </div>)}
    </section>

    {mode === "planner" && <section className="planner-tools">
      <div className="planner-section-head"><div><strong>Read-only planning tools</strong><span>Campus pages are read only. Nothing is clicked or submitted.</span></div>{plannerInput && <span className="data-pill">{plannerInput.semester || "Planner data loaded"}</span>}</div>
      <div className="route-grid">
        {["visitenkarte", "results", "registration", "my-lvs"].map((routeId) => {
          const route = routes.find((item) => item.id === routeId);
          return <button key={routeId} className="route-button" onClick={() => void openRoute(routeId)} disabled={busy || !serverReady}><span>{routeId === "results" ? "✓" : routeId === "registration" ? "+" : routeId === "my-lvs" ? "≡" : "◎"}</span>{route?.label || routeId}<i>↗</i></button>;
        })}
      </div>
      <div className="collector-actions">
        <button className="secondary-button" onClick={() => void collectCurrentPage()} disabled={busy}>Read this page</button>
        <button className="secondary-button" onClick={() => fileInputRef.current?.click()} disabled={fileBusy}>Import planner JSON</button>
        <button className="secondary-button" onClick={() => pdfInputRef.current?.click()} disabled={fileBusy}>Import curriculum PDF</button>
        <input ref={fileInputRef} className="hidden-input" type="file" accept=".json,application/json" onChange={(event) => void importPlannerFile(event.target.files?.[0])}/>
        <input ref={pdfInputRef} className="hidden-input" type="file" accept=".pdf,application/pdf" onChange={(event) => void importCurriculumPdf(event.target.files?.[0])}/>
      </div>
      <label className="curriculum-version-label">Curriculum version (if known)<input value={curriculumVersion} onChange={(event) => setCurriculumVersion(event.target.value)} placeholder="Enter the official version/year" /></label>
      {observedProgramme && <div className="dataset-summary"><strong>Programme read from Meine Visitenkarte</strong><span>{observedProgramme} · held in this side panel session only</span></div>}
      {activeCurriculum && <div className="dataset-summary"><strong>{activeCurriculum.resolution.status === "selected" ? "Local curriculum source" : "Local curriculum status"}</strong><span>{activeCurriculum.selectedSummary ? `${activeCurriculum.selectedSummary.sourceFilename} · ${activeCurriculum.selectedSummary.curriculumVersion || "version unclear"} · ${activeCurriculum.selectedSummary.courseCandidateCount} course candidates${activeCurriculum.selectedSummary.degreeEcts ? ` · ${activeCurriculum.selectedSummary.degreeEcts} ECTS` : ""}` : activeCurriculum.resolution.warnings.join(" ") || activeCurriculum.resolution.status}</span></div>}
      {plannerInput && <div className="dataset-summary"><strong>{plannerInput.programme || observedProgramme || "Programme not specified"}</strong><span>{plannerInput.courses.length} course components · {plannerInput.completedCourseIds?.length || 0} reviewed completed IDs · {plannerInput.passedCourseIds?.length || 0} result candidates to review · {plannerInput.registeredCourseIds?.length || 0} current registrations</span><button className="text-button" onClick={() => { setPlannerInput(null); setSchedule(null); }}>Clear loaded planner data</button></div>}
      {collections.length > 0 && <div className="collected-list">{collections.slice(-3).map((item, index) => <div key={`${item.title}-${index}`}><span className="collection-dot"/><div><strong>{item.title}</strong><small>{item.kind.replaceAll("-", " ")} · {item.rows} course rows · {item.passed} passed IDs</small><small>{item.warning}</small></div></div>)}</div>}
      {curriculum && <div className="curriculum-preview"><div><strong>Curriculum text extracted locally</strong><span>{curriculum.pages} pages · {curriculum.candidates.length} unverified row candidates</span></div><button className="text-button" onClick={downloadCurriculumText}>Save extracted text</button><details><summary>Review first candidate rows</summary>{curriculum.candidates.slice(0, 12).map((candidate, index) => <small key={`${candidate.courseId || candidate.title}-${index}`}>{candidate.courseId || "No ID"} · {candidate.courseType || "type unclear"} · {candidate.title} · {candidate.ects ?? "?"} ECTS · review required</small>)}{curriculum.warnings.map((warning) => <small className="warning-text" key={warning}>{warning}</small>)}</details></div>}
      <p className="manual-note">You complete course and exam registrations yourself. Unknown prerequisites or unverified curriculum data are never treated as proof of eligibility.</p>
    </section>}

    {status && <div className={`activity-line ${mode === "guide" ? "quiet" : ""}`}><span className="pulse-dot"/>{status}</div>}

    <div className="composer-wrap">
      <form className="composer" onSubmit={handleSubmit}>
        <textarea aria-label="Ask Campus Copilot" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submitPrompt(); } }} placeholder={mode === "guide" ? "Ask about the AAU portal…" : "Describe your semester preferences…"} rows={1} disabled={busy}/>
        {busy ? <span className="send-spinner" aria-label="Working">…</span> : <button type="submit" className="send-button" disabled={!draft.trim()} aria-label="Send message">↑</button>}
      </form>
      <div className="composer-foot"><span>{aiConsent === true ? `With consent, recent chat and relevant AAU facts may be sent to ${modelName}; live portal tables stay local.` : "Answers stay on this computer. Live portal tables are read locally and never sent to OpenAI."}</span><span>{plannerInput ? `${plannerInput.courses.length} course components loaded` : ""}</span></div>
    </div>
  </main>;
}

function ScheduleCard({ result, preliminary, metadata, input, selected, onSelect }: { result: ScheduleResult; preliminary: boolean; metadata?: PlanReply; input: PlannerInput | null; selected: number; onSelect: (index: number) => void }) {
  if (!result.solutions.length) return <div className="schedule-card"><div className="schedule-label"><span>{preliminary ? "PRELIMINARY" : "CONFLICT CHECK"}</span><strong>No valid schedule</strong></div><ul className="conflict-list">{result.conflictReasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>{result.warnings.length > 0 && <p className="schedule-warning">{result.warnings.slice(0, 4).join(" · ")}</p>}</div>;
  const choice = result.solutions[Math.min(selected, result.solutions.length - 1)]!;
  const weekdayEvents = choice.courses.flatMap((course) => course.sessions.flatMap((session) => (session.weekdays ?? []).map((weekday) => ({ course, session, weekday }))));
  const datedEvents = choice.courses.flatMap((course) => course.sessions.flatMap((session) => (session.dates ?? []).map((date) => ({ course, session, date }))));
  const daySet = new Set(choice.weekdaysOnCampus);
  const weekdayFree = [0, 1, 2, 3, 4].filter((day) => !daySet.has(day)).length;
  const allTimes = choice.courses.flatMap((course) => course.sessions.map((session) => [session.start, session.end]));
  const earliest = allTimes.map((item) => item[0]).sort()[0];
  const latest = allTimes.map((item) => item[1]).sort().at(-1);
  const chosenIds = new Set(choice.courses.map((course) => course.courseId));
  const deferred = input?.courses.filter((course) => !chosenIds.has(course.courseId) && !(input.completedCourseIds || []).includes(course.courseId)).slice(0, 6) || [];
  return <div className="schedule-card">
    <div className="schedule-label"><span>{preliminary ? "PRELIMINARY" : "VERIFIED INPUT"}</span><strong>{metadata?.semester || "Schedule option"}</strong></div>
    {metadata?.programme && <p className="schedule-programme">{metadata.programme}{metadata.curriculumVersion ? ` · ${metadata.curriculumVersion}` : ""}</p>}
    <div className="schedule-stats"><div><b>{choice.totalEcts}</b><span>ECTS</span></div><div><b>{weekdayFree}</b><span>weekday gaps</span></div><div><b>{choice.courses.length}</b><span>components</span></div><div><b>{earliest || "—"}</b><span>first class</span></div></div>
    <div className="calendar-wrap"><div className="calendar-grid">{DAYS.slice(0, 5).map((day, dayIndex) => {
      const events = weekdayEvents.filter((event) => event.weekday === dayIndex).sort((a, b) => a.session.start.localeCompare(b.session.start));
      return <section key={day} className={`calendar-day ${events.length ? "has-events" : ""}`}><strong>{day}</strong>{events.length ? events.map(({ course, session }, eventIndex) => <article key={`${course.courseId}-${session.id}-${eventIndex}`} title={`${course.title} · ${course.courseId}`}><time>{session.start}</time><b>{course.courseType || course.title}</b><small>{course.courseId} · {session.end}</small></article>) : <span className="day-free">Free</span>}</section>;
    })}</div></div>
    <div className="calendar-list">{choice.courses.map((course) => <article key={course.courseId} className="course-card"><span className="course-dot"/><div><strong>{course.title}</strong><small>{course.courseId} · {course.courseType || "Type not given"} · Group {course.groupId} · {course.ects} ECTS {course.required ? "· required" : ""}{course.track ? ` · DMCC ${course.track}` : ""}{course.recommendedSemester ? ` · recommended semester ${course.recommendedSemester}` : ""}</small>{course.courseUrl && <a href={course.courseUrl} target="_blank" rel="noreferrer">Course details ↗</a>}{course.curriculumSource?.document && <small>Curriculum source: {course.curriculumSource.document}{course.curriculumSource.page ? `, p. ${course.curriculumSource.page}` : ""}</small>}{course.sessions.filter((session) => !session.weekdays?.length).map((session) => <small className="course-sessions" key={session.id}>{(session.dates || []).join(", ") || `${session.startDate || "Date unclear"}–${session.endDate || ""}`} · {session.start}–{session.end}{session.label ? ` · ${session.label}` : ""}</small>)}</div></article>)}</div>
    {datedEvents.length > 0 && <details className="dated-events"><summary>Irregular and block sessions ({datedEvents.length})</summary>{datedEvents.map(({ course, session, date }, index) => <small key={`${course.courseId}-${date}-${index}`}>{date} · {session.start}–{session.end} · {course.courseId} {session.label || ""}</small>)}</details>}
    <div className="schedule-summary">Last class ends {latest || "—"} · {choice.weekdaysOnCampus.map((day) => DAYS[day]).join(", ") || "No weekly sessions"}</div>
    {choice.satisfiedPreferences.length > 0 && <p className="schedule-satisfied">✓ {choice.satisfiedPreferences.join(" · ")}</p>}
    {choice.tradeoffs.length > 0 && <p className="schedule-tradeoff">Flexible preferences missed: {choice.tradeoffs.join(" · ")}</p>}
    {deferred.length > 0 && <details className="deferred-list"><summary>Not selected from supplied data ({deferred.length}{(input?.courses.length || 0) > deferred.length + choice.courses.length ? "+" : ""})</summary>{deferred.map((course) => <small key={course.courseId}>{course.courseId} · {course.title}</small>)}</details>}
    {result.solutions.length > 1 && <div className="alternatives">{result.solutions.map((item, index) => <button key={`${item.totalEcts}-${index}`} className={selected === index ? "selected" : ""} onClick={() => onSelect(index)}>Option {index + 1} · {item.totalEcts} ECTS</button>)}</div>}
    {(metadata?.notes || []).map((note) => <p className="schedule-note" key={note}>{note}</p>)}
    {(metadata?.warnings || result.warnings).length > 0 && <details className="schedule-warning"><summary>Check these data notes ({(metadata?.warnings || result.warnings).length})</summary>{(metadata?.warnings || result.warnings).slice(0, 12).map((warning) => <small key={warning}>{warning}</small>)}</details>}
    <div className="manual-note">Plan only. Complete registration yourself in <strong>LV Anmeldung</strong>; check exam registration separately.</div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App/></React.StrictMode>);
