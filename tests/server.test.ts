import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

let server: ChildProcess | undefined;
let serverOutput = "";
let baseUrl = "";
let pairingToken = "";

type LocalServerOptions = { openAiBaseUrl?: string; developerMode?: boolean };

async function reservePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => listener.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a local port.");
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return address.port;
}

async function startLocalServer(options: LocalServerOptions = {}) {
  const port = await reservePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverOutput = "";
  server = spawn(process.execPath, ["--import", "tsx", "apps/server/src/index.ts"], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), OPENAI_API_KEY: options.openAiBaseUrl ? "test-key" : "", OPENAI_BASE_URL: options.openAiBaseUrl || "", CAMPUS_COPILOT_DEVELOPER_MODE: options.developerMode ? "true" : "false" }, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout?.on("data", (chunk: Buffer) => { serverOutput += chunk.toString(); });
  server.stderr?.on("data", (chunk: Buffer) => { serverOutput += chunk.toString(); });
  for (let attempt = 0; attempt < 60; attempt++) {
    const match = /Pairing token \(paste into the extension, not into chat\): ([\w-]+)/.exec(serverOutput);
    if (match) pairingToken = match[1]!;
    if (pairingToken) { try { if ((await fetch(`${baseUrl}/api/health`)).ok) return; } catch { /* server starting */ } }
    if (server.exitCode !== null) throw new Error(`Local server exited: ${serverOutput}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Local server did not start: ${serverOutput}`);
}

async function startMockResponsesApi() {
  const requests: Array<Record<string, unknown>> = [];
  const mock = createHttpServer((request, response) => {
    let rawBody = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => { rawBody += chunk; });
    request.on("end", () => {
      if (request.method !== "POST" || request.url !== "/v1/responses") {
        response.writeHead(404).end();
        return;
      }
      requests.push(JSON.parse(rawBody) as Record<string, unknown>);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        id: `resp_${requests.length}`,
        object: "response",
        created_at: Math.floor(Date.now() / 1000),
        status: "completed",
        output: [{ type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Добро пожаловать! Вот проверенный ответ модели." }] }],
        usage: { input_tokens: 120, output_tokens: 16, total_tokens: 136 },
      }));
    });
  });
  await new Promise<void>((resolve, reject) => { mock.once("error", reject); mock.listen(0, "127.0.0.1", resolve); });
  const address = mock.address();
  if (!address || typeof address === "string") throw new Error("Could not start the mocked Responses API.");
  return { mock, requests, baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

async function stopMockResponsesApi(mock?: HttpServer) {
  if (mock?.listening) await new Promise<void>((resolve) => mock.close(() => resolve()));
}

async function stopLocalServer() {
  if (server && server.exitCode === null) { server.kill(); await Promise.race([once(server, "exit"), new Promise((resolve) => setTimeout(resolve, 2000))]); }
  server = undefined;
  pairingToken = "";
}

afterEach(async () => stopLocalServer());

describe("local knowledge and planner service", () => {
  it("answers known questions locally and exposes the current curated routes", async () => {
    await startLocalServer();
    const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json()) as { ok: boolean; apiKeyConfigured: boolean; model: string };
    expect(health.ok).toBe(true);
    expect(health.apiKeyConfigured).toBe(false);
    expect(health.model).toBe("gpt-6-luna");
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${pairingToken}` };

    const guide = await fetch(`${baseUrl}/api/guide/answer`, { method: "POST", headers, body: JSON.stringify({ question: "How do I connect to university Wi-Fi?" }) }).then((response) => response.json()) as { answer: string; matched: boolean; needsAi: boolean };
    expect(guide.matched).toBe(true);
    expect(guide.needsAi).toBe(false);
    expect(guide.answer).toContain("WLAN Access Code");

    const russian = await fetch(`${baseUrl}/api/guide/answer`, { method: "POST", headers, body: JSON.stringify({ question: "Где посмотреть оценки?" }) }).then((response) => response.json()) as { locale: string; answer: string };
    expect(russian.locale).toBe("ru");
    expect(russian.answer).toContain("Meine Prüfungsleistungen");

    const missing = await fetch(`${baseUrl}/api/guide/answer`, { method: "POST", headers, body: JSON.stringify({ question: "Can I file a specific application?" }) }).then((response) => response.json()) as { needsAi: boolean; aiAvailable: boolean };
    expect(missing.needsAi).toBe(false);
    expect(missing.aiAvailable).toBe(false);

    const routes = await fetch(`${baseUrl}/api/knowledge/routes`, { headers }).then((response) => response.json()) as { routes: Array<{ id: string; url?: string }> };
    expect(routes.routes.find((route) => route.id === "visitenkarte")?.url).toBe("https://campus.aau.at/sp/ctl/visitenkarte");

    const curriculumCatalog = await fetch(`${baseUrl}/api/curricula/catalog`, { headers }).then((response) => response.json()) as { programmes: Array<{ key: string }>; documents: Array<{ filename: string; programmeKey: string }> };
    expect(curriculumCatalog.programmes.map((programme) => programme.key)).toEqual(["rai", "ibec", "dmcc"]);
    expect(curriculumCatalog.documents.map((document) => document.filename)).toEqual(["dmcc.pdf", "ibec.pdf", "robotics-ai.pdf"]);
    const curriculumAnswer = await fetch(`${baseUrl}/api/guide/answer`, { method: "POST", headers, body: JSON.stringify({ question: "What should I take in my first semester?", programme: "DMC²" }) }).then((response) => response.json()) as { answer: string; needsAi: boolean; matched: boolean };
    expect(curriculumAnswer.matched).toBe(true);
    expect(curriculumAnswer.needsAi).toBe(false);
    expect(curriculumAnswer.answer).toContain("Introduction to DMC²: Key Theories and Approaches");
    expect(curriculumAnswer.answer).toContain("dmcc.pdf");
    expect(curriculumAnswer.answer).not.toContain("Relevant local curriculum excerpts");

    const ibecSecond = await fetch(`${baseUrl}/api/guide/answer`, { method: "POST", headers, body: JSON.stringify({ question: "What courses should I take in semester two of IBEC?", programme: "IBEC", consentGiven: false }) }).then((response) => response.json()) as { answer: string };
    expect(ibecSecond.answer).toContain("not an exact LV list");
    expect(ibecSecond.answer).toContain("recommended semester range");
    expect(ibecSecond.answer).toContain("ibec.pdf");
    expect(ibecSecond.answer).toContain("must not be added as one semester's workload");

    const curriculumPlan = await fetch(`${baseUrl}/api/planner/from-curriculum`, { method: "POST", headers, body: JSON.stringify({ programme: "IBEC", requestText: "Plan my first semester" }) });
    expect(curriculumPlan.status).toBe(200);
    const curriculumPlanPayload = await curriculumPlan.json() as { source: { filename: string; courseCandidateCount: number } };
    expect(curriculumPlanPayload.source).toMatchObject({ filename: "ibec.pdf" });
    expect(curriculumPlanPayload.source.courseCandidateCount).toBeGreaterThan(0);

    const diagnostics = await fetch(`${baseUrl}/api/diagnostics`, { headers }).then((response) => response.json()) as { modelAvailabilityVerifiedForProject: boolean; maxOutputTokens: number };
    expect(diagnostics.modelAvailabilityVerifiedForProject).toBe(false);
    expect(diagnostics.maxOutputTokens).toBeLessThanOrEqual(600);
  });

  it("collects only same-origin offering rows and optimizes required components with one alternative", async () => {
    await startLocalServer();
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${pairingToken}` };
    const collect = await fetch(`${baseUrl}/api/planner/collect`, { method: "POST", headers, body: JSON.stringify({ page: { url: "https://campus.aau.at/navmenu/studien.jsp?switchcontent=lvliste", title: "LV Anmeldung", kind: "course-offerings", observedAt: "2026-11-28T00:00:00Z", tables: [{ headers: ["LV-Nr", "Bezeichnung", "LV-Art", "ECTS", "Gruppe", "Wochentag", "Zeit"], rows: [["311.200", "Analysis I", "VO", "4", "1", "Mo", "10:00 - 12:00"]] }] } }) }).then((response) => response.json()) as { recognizedRows: number; courses: Array<{ courseId: string; registrationEligibility?: string }> };
    expect(collect.recognizedRows).toBe(1);
    expect(collect.courses[0]?.registrationEligibility).toBe("unknown");

    const input = {
      schemaVersion: 1,
      programme: "Test programme",
      semester: "Sommersemester 2027",
      passedCourseIds: ["311.200"],
      courses: [
        { courseId: "311.200", title: "Analysis Lecture", courseType: "VO", ects: 4, required: true, registrationEligibility: "eligible", prerequisiteStatus: "met", groups: [{ groupId: "VO", sessions: [{ id: "vo", weekdays: [0], start: "10:00", end: "12:00" }] }] },
        { courseId: "311.201", title: "Analysis Exercise A", courseType: "UE", ects: 2, choiceGroup: "analysis-exercises", choiceRequired: true, registrationEligibility: "eligible", prerequisiteStatus: "met", groups: [{ groupId: "A", sessions: [{ id: "ue-a", weekdays: [2], start: "10:00", end: "12:00" }] }] },
        { courseId: "311.202", title: "Analysis Exercise B", courseType: "UE", ects: 2, choiceGroup: "analysis-exercises", choiceRequired: true, registrationEligibility: "eligible", prerequisiteStatus: "met", groups: [{ groupId: "B", sessions: [{ id: "ue-b", weekdays: [1], start: "10:00", end: "12:00" }] }] },
      ],
    };
    const plan = await fetch(`${baseUrl}/api/planner/solve`, { method: "POST", headers, body: JSON.stringify({ input, requestText: "I cannot attend on Tuesday, aim for 6 ECTS" }) }).then((response) => response.json()) as { result: { status: string; solutions: Array<{ totalEcts: number; courses: Array<{ courseId: string }> }> }; notes: string[]; manualRegistrationRequired: boolean };
    expect(plan.result.status).toBe("ok");
    expect(plan.result.solutions[0]?.totalEcts).toBe(6);
    expect(plan.result.solutions[0]?.courses.map((course) => course.courseId).sort()).toEqual(["311.200", "311.201"]);
    expect(plan.notes.join(" ")).toContain("positive result candidate");
    expect(plan.manualRegistrationRequired).toBe(true);
  });

  it("keeps synthetic data behind explicit developer mode and removes the autonomous agent endpoint", async () => {
    await startLocalServer();
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${pairingToken}` };
    const hiddenDemo = await fetch(`${baseUrl}/api/schedule/demo`, { method: "POST", headers, body: JSON.stringify({ preferences: { hardDaysOff: [2], earliestStart: "10:00", targetEcts: 16 } }) });
    expect(hiddenDemo.status).toBe(404);
    await stopLocalServer();
    await startLocalServer({ developerMode: true });
    const developerHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${pairingToken}` };
    const demo = await fetch(`${baseUrl}/api/schedule/demo`, { method: "POST", headers: developerHeaders, body: JSON.stringify({ preferences: { hardDaysOff: [2], earliestStart: "10:00", targetEcts: 16 } }) }).then((response) => response.json()) as { label: string; result: { status: string; solutions: Array<{ totalEcts: number }> } };
    expect(demo.label).toContain("SYNTHETIC DEMO DATA");
    expect(demo.result.status).toBe("ok");
    expect(demo.result.solutions[0]?.totalEcts).toBe(16);

    const oldAgent = await fetch(`${baseUrl}/api/agent/run`, { method: "POST", headers: developerHeaders, body: JSON.stringify({ taskId: "not-a-task", prompt: "click register", page: { url: "https://campus.aau.at/" }, consent: true }) });
    expect(oldAgent.status).toBe(404);
    const hostileOrigin = await fetch(`${baseUrl}/api/planner/solve`, { method: "POST", headers: { ...headers, Origin: "https://example.org" }, body: JSON.stringify({}) });
    expect(hostileOrigin.status).toBe(403);
  });

  it("uses one mocked model request per consented message and sends recent context plus structured curriculum evidence", async () => {
    const mock = await startMockResponsesApi();
    try {
      await startLocalServer({ openAiBaseUrl: mock.baseUrl });
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${pairingToken}` };
      const answer = async (body: Record<string, unknown>) => fetch(`${baseUrl}/api/guide/answer`, { method: "POST", headers, body: JSON.stringify(body) }).then((response) => response.json()) as Promise<{ answer: string; aiUsed?: boolean }>;

      const noConsent = await answer({ question: "Привет", consentGiven: false });
      expect(noConsent.aiUsed).toBeUndefined();
      expect(mock.requests).toHaveLength(0);

      const firstQuestion = "Какие предметы мне брать в первом семестре?";
      const unresolved = await answer({ question: firstQuestion, consentGiven: true, history: [{ role: "user", text: firstQuestion }, { role: "assistant", text: "Какую программу вы изучаете?" }], conversationState: { lastUnresolvedQuestion: firstQuestion } });
      expect(unresolved.aiUsed).toBe(true);
      const resolved = await answer({
        question: "Робототехника.",
        resolvedQuestion: firstQuestion,
        consentGiven: true,
        programme: "Robotics and Artificial Intelligence",
        studyStartYear: 2024,
        history: [{ role: "user", text: firstQuestion }, { role: "assistant", text: "Какую программу вы изучаете?" }, { role: "user", text: "Робототехника." }],
        conversationState: { programme: "Robotics and Artificial Intelligence", lastUnresolvedQuestion: firstQuestion },
      });
      expect(resolved.aiUsed).toBe(true);
      const resolvedInput = String(mock.requests[1]?.input || "");
      expect(resolvedInput).toContain("Robotics and Artificial Intelligence");
      expect(resolvedInput).toContain("Introduction to the Robotics and Artificial Intelligence Program");
      expect(resolvedInput).toContain("robotics-ai.pdf");
      expect(resolvedInput).toContain(firstQuestion);

      await answer({ question: "What courses should I take in semester two of IBEC?", consentGiven: true, programme: "IBEC", studyStartYear: 2025, history: [{ role: "user", text: "What courses should I take in semester two of IBEC?" }] });
      expect(mock.requests).toHaveLength(3);
      const ibecInput = String(mock.requests[2]?.input || "");
      expect(ibecInput).toContain("International Business and Economics");
      expect(ibecInput).toContain("recommended semester range");
      expect(ibecInput).toContain("not an exact LV list");
      expect(String(mock.requests[2]?.instructions || "")).toContain("CURRENT message");
    } finally {
      await stopLocalServer();
      await stopMockResponsesApi(mock.mock);
    }
  });
});
