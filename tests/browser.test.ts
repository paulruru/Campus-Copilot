import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); delete (globalThis as Record<string, unknown>).__ccListener; });

describe("read-only Campus collector", () => {
  it("reads same-origin course tables but does not expose inputs or external links", async () => {
    const dom = new JSDOM(`<!doctype html><html lang="de"><head><title>LV Anmeldung</title></head><body>
      <main><h1>LV Anmeldung</h1><table><thead><tr><th>LV-Nr</th><th>Bezeichnung</th><th>LV-Art</th><th>ECTS</th><th>Gruppe</th><th>Wochentag</th><th>Zeit</th></tr></thead>
      <tbody><tr><td>311.200</td><td>Analysis I</td><td>VO</td><td>4</td><td>1</td><td>Mo</td><td>10:00 - 12:00</td></tr></tbody></table>
      <label>Password<input type="password" value="never collect me"></label>
      <a href="https://campus.aau.at/navmenu/studien.jsp?switchcontent=lvliste">LV Anmeldung</a>
      <a href="https://example.org/private">External account</a>
      <form><button type="submit">Register for course</button></form></main></body></html>`, { url: "https://campus.aau.at/navmenu/studien.jsp?switchcontent=lvliste" });
    const rect = () => ({ width: 120, height: 24, top: 0, left: 0, right: 120, bottom: 24, x: 0, y: 0, toJSON() { return this; } });
    Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", { value: rect });
    const globals: Record<string, unknown> = {
      window: dom.window,
      document: dom.window.document,
      location: dom.window.location,
      chrome: { runtime: { onMessage: { addListener: (callback: (...args: unknown[]) => unknown) => { (globalThis as Record<string, unknown>).__ccListener = callback; } } } },
      HTMLElement: dom.window.HTMLElement,
      HTMLAnchorElement: dom.window.HTMLAnchorElement,
      HTMLTableElement: dom.window.HTMLTableElement,
      URL: dom.window.URL,
    };
    for (const [key, value] of Object.entries(globals)) vi.stubGlobal(key, value);
    await import("../apps/extension/src/content.ts");
    const listener = (globalThis as Record<string, unknown>).__ccListener as (message: unknown, sender: unknown, sendResponse: (value: unknown) => void) => unknown;
    const response = await new Promise<PageResult>((resolve) => listener({ type: "CAMPUS_COPILOT_READ_PLANNER" }, {}, (value) => resolve(value as PageResult)));
    expect(response.ok).toBe(true);
    expect(response.page?.kind).toBe("course-offerings");
    expect(response.page?.tables[0]?.rows[0]).toContain("311.200");
    expect(response.page?.text).not.toContain("never collect me");
    expect(response.page?.links?.some((link) => link.href.includes("example.org"))).toBe(false);
    expect(response.page).not.toHaveProperty("interactive");

    let invoked = false;
    const legacy = listener({ type: "CAMPUS_COPILOT_TOOL", request: { name: "click" } }, {}, () => { invoked = true; });
    expect(legacy).toBe(false);
    expect(invoked).toBe(false);
    dom.window.close();
  });

  it("refuses to collect a credential page", async () => {
    const dom = new JSDOM(`<!doctype html><html><head><title>WLAN Access Code</title></head><body><h1>WLAN Passwort</h1><p>WLAN Access Code</p><table><tr><td>secret</td></tr></table></body></html>`, { url: "https://campus.aau.at/sp/wlan" });
    Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", { value: () => ({ width: 100, height: 20 }) });
    for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, location: dom.window.location, chrome: { runtime: { onMessage: { addListener: (callback: (...args: unknown[]) => unknown) => { (globalThis as Record<string, unknown>).__ccListener = callback; } } } }, HTMLElement: dom.window.HTMLElement, HTMLAnchorElement: dom.window.HTMLAnchorElement, HTMLTableElement: dom.window.HTMLTableElement, URL: dom.window.URL })) vi.stubGlobal(key, value);
    await import("../apps/extension/src/content.ts");
    const listener = (globalThis as Record<string, unknown>).__ccListener as (message: unknown, sender: unknown, sendResponse: (value: unknown) => void) => unknown;
    const response = await new Promise<PageResult>((resolve) => listener({ type: "CAMPUS_COPILOT_READ_PLANNER" }, {}, (value) => resolve(value as PageResult)));
    expect(response.page?.sensitivePage).toBe(true);
    expect(response.page?.tables).toEqual([]);
    expect(response.page?.text).toContain("was not collected");
    expect(response.page?.text).not.toContain("secret");
    dom.window.close();
  });

  it("reads only the programme and study-start year needed for local curriculum selection from the profile", async () => {
    const dom = new JSDOM(`<!doctype html><html lang="de"><head><title>Meine Visitenkarte</title></head><body><table>
      <tr><th>Studienprogramm</th><td>Bachelor Robotics &amp; AI (RAI)</td></tr>
      <tr><th>Studienbeginn</th><td>Wintersemester 2024/25</td></tr>
      <tr><th>Geburtsdatum</th><td>1990-01-01</td></tr>
    </table></body></html>`, { url: "https://campus.aau.at/sp/ctl/visitenkarte" });
    Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", { value: () => ({ width: 100, height: 20 }) });
    for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, location: dom.window.location, chrome: { runtime: { onMessage: { addListener: (callback: (...args: unknown[]) => unknown) => { (globalThis as Record<string, unknown>).__ccListener = callback; } } } }, HTMLElement: dom.window.HTMLElement, HTMLAnchorElement: dom.window.HTMLAnchorElement, HTMLTableElement: dom.window.HTMLTableElement, URL: dom.window.URL })) vi.stubGlobal(key, value);
    await import("../apps/extension/src/content.ts");
    const listener = (globalThis as Record<string, unknown>).__ccListener as (message: unknown, sender: unknown, sendResponse: (value: unknown) => void) => unknown;
    const response = await new Promise<PageResult>((resolve) => listener({ type: "CAMPUS_COPILOT_READ_PLANNER" }, {}, (value) => resolve(value as PageResult)));
    expect(response.page?.programme).toBe("Bachelor Robotics & AI (RAI)");
    expect(response.page?.studyStartYear).toBe(2024);
    expect(response.page?.text).not.toContain("1990-01-01");
    dom.window.close();
  });
});

type PageResult = { ok: boolean; page?: { kind: string; text: string; sensitivePage: boolean; programme?: string; studyStartYear?: number; tables: Array<{ rows: string[][] }>; links?: Array<{ href: string }> } };
