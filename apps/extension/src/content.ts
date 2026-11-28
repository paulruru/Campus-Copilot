type RouteRequest = { aliases: string[] };

function cleanText(value: string, max = 5000): string {
  return (value || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email hidden]")
    .replace(/\b(?:\+?43[\s/-]?)?(?:\(?0\)?[\s/-]?)?(?:\d[\s/-]?){7,14}\b/g, "[number hidden]")
    .split(/\n+/)
    .filter((line) => !/(?:wlan|wi[ -]?fi).{0,30}(?:password|passwort|code|zugang)|(?:password|passwort|access code|matrikelnummer|date of birth|geburtsdatum|address|adresse|wohnort)/i.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function visible(element: Element): boolean {
  const view = element.ownerDocument.defaultView || window;
  const style = view.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.display !== "none" && style.visibility !== "hidden" && (style.opacity === "" || Number(style.opacity) > 0) && rect.width > 0 && rect.height > 0;
}

function pageDocuments(): Document[] {
  const documents: Document[] = [document];
  const seen = new Set<Document>(documents);
  for (let index = 0; index < documents.length && documents.length < 16; index++) {
    const owner = documents[index]!;
    for (const frame of owner.querySelectorAll<HTMLElement>("iframe,frame")) {
      if (!visible(frame)) continue;
      try {
        const child = (frame as HTMLIFrameElement).contentDocument;
        if (!child || seen.has(child) || !child.body) continue;
        if (child.defaultView?.location.origin !== "https://campus.aau.at") continue;
        seen.add(child);
        documents.push(child);
      } catch { /* Cross-origin frames are not read. */ }
    }
  }
  return documents;
}

function redactSensitiveTable(table: HTMLTableElement) {
  const headers = [...table.querySelectorAll("thead th")].map((cell) => cleanText(cell.textContent || "", 100));
  const sensitive = headers.some((header) => /password|passwort|wlan|wi.?fi|matrikelnummer|date of birth|geburtsdatum|address|adresse/i.test(header));
  if (sensitive && headers.length <= 2) return undefined;
  const keepIndexes = headers.map((_header, index) => index).filter((index) => !/password|passwort|wlan|wi.?fi|matrikelnummer|date of birth|geburtsdatum|address|adresse/i.test(headers[index] || ""));
  return {
    caption: cleanText(table.caption?.innerText || "", 180),
    headers: headers.length ? keepIndexes.map((index) => headers[index] || "") : [],
    rows: [...table.querySelectorAll("tbody tr")].slice(0, 80).map((row) => {
      const cells = [...row.querySelectorAll("th,td")].map((cell) => cleanText(cell.textContent || "", 240));
      return (headers.length ? keepIndexes : cells.map((_cell, index) => index)).map((index) => cells[index] || "");
    }).filter((row) => row.some(Boolean)),
  };
}

function getTables(documents: Document[]) {
  return documents.flatMap((owner) => [...owner.querySelectorAll<HTMLTableElement>("table")].filter(visible).slice(0, 16).map(redactSensitiveTable).filter((table) => table !== undefined)).slice(0, 16);
}

function getLinks(documents: Document[]) {
  return documents.flatMap((owner) => [...owner.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(visible).map((link) => {
    const href = link.href;
    try {
      if (new URL(href).origin !== "https://campus.aau.at") return undefined;
      const text = cleanText(link.innerText || link.getAttribute("aria-label") || "", 180);
      return text ? { text, href } : undefined;
    } catch { return undefined; }
  }).filter((link) => link !== undefined)).slice(0, 100);
}

function getCourseLinks(documents: Document[]) {
  const found: Array<{ courseId: string; title: string; url: string }> = [];
  for (const owner of documents) {
    for (const row of owner.querySelectorAll<HTMLTableRowElement>("table tr")) {
      if (!visible(row)) continue;
      const rowText = cleanText(row.innerText || row.textContent || "", 800);
      const courseId = /\b\d{2,3}\.\d{3}\b/.exec(rowText)?.[0];
      if (!courseId) continue;
      const cells = [...row.querySelectorAll("th,td")].map((cell) => cleanText(cell.textContent || "", 240));
      const title = cells.find((cell) => cell.length > 4 && !/\d{2,3}\.\d{3}|\b\d+(?:[.,]\d+)?\s*(?:ECTS|credits?)\b/i.test(cell)) || courseId;
      for (const link of row.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        if (!visible(link)) continue;
        try {
          const href = new URL(link.href);
          if (href.origin !== "https://campus.aau.at") continue;
          found.push({ courseId, title: cleanText(link.innerText || link.getAttribute("aria-label") || title, 200), url: href.href });
        } catch { /* Ignore malformed links. */ }
      }
    }
  }
  return [...new Map(found.map((item) => [`${item.courseId}|${item.url}`, item])).values()].slice(0, 150);
}

function pageKind(url: string, title: string, text: string): string {
  const route = `${url} ${title}`;
  const source = `${route} ${text.slice(0, 1000)}`;
  if (/wlan|wi[ -]?fi|access code/i.test(route)) return "sensitive-credentials";
  if (/visitenkarte|student profile/i.test(route)) return "profile";
  if (/wlan|wi[ -]?fi|access code/i.test(text.slice(0, 1000))) return "sensitive-credentials";
  if (/lv.?detail|lehrveranstaltung.{0,20}detail|course.{0,20}details/i.test(route)) return "course-offerings";
  if (/pru.?fungsleistungen|grades|academic results/i.test(source)) return "academic-results";
  if (/lv anmeldung|lehrveranstaltungsangebot|course offerings/i.test(source)) return "course-offerings";
  if (/meine termine|timetable|stundenplan/i.test(source)) return "timetable";
  if (/meine lvs|registered courses/i.test(source)) return "registered-courses";
  if (/curriculum|curricula|studienplan/i.test(source)) return "curriculum";
  return "other-campus-page";
}

function profileValue(documents: Document[], labelPattern: RegExp, maxValue = 200): string | undefined {
  for (const owner of documents) {
    for (const row of owner.querySelectorAll("tr")) {
      const cells = [...row.querySelectorAll("th,td")];
      const label = cleanText(cells[0]?.textContent || "", 100);
      const value = cleanText(cells[1]?.textContent || "", maxValue);
      if (labelPattern.test(label) && value) return value;
    }
    for (const label of owner.querySelectorAll<HTMLElement>("label,dt")) {
      if (!labelPattern.test(cleanText(label.innerText || label.textContent || "", 100))) continue;
      const value = cleanText(label.parentElement?.querySelector("dd")?.textContent || label.parentElement?.textContent?.replace(label.textContent || "", "") || "", maxValue);
      if (value) return value;
    }
  }
  return undefined;
}

function programmeLabel(documents: Document[]): string | undefined {
  return profileValue(documents, /^(studienprogramm|studienrichtung|studium|degree programme|degree program|programme)$/i);
}

function studyStartYear(documents: Document[]): number | undefined {
  const value = profileValue(documents, /^(studienbeginn|beginn des studiums|studienstart|start of studies|study start|start date of studies)$/i, 80);
  const year = value && /\b(19\d{2}|20\d{2})\b/.exec(value)?.[1];
  return year ? Number(year) : undefined;
}

function curriculumVersion(documents: Document[]): string | undefined {
  return profileValue(documents, /^(curriculum version|studienplan version|version des curriculums|curriculum)$/i, 100);
}

function collectPlannerPage() {
  if (location.origin !== "https://campus.aau.at") return { ok: false, error: "Only the AAU Campus origin is available." };
  const documents = pageDocuments();
  const title = cleanText(document.title, 180);
  const url = location.href;
  const rawLines = documents.flatMap((owner) => (owner.body?.innerText || owner.body?.textContent || "").split(/\n+/)).map((line) => cleanText(line, 800)).filter(Boolean);
  const routeKind = pageKind(url, title, "");
  const safeText = routeKind === "profile" || routeKind === "sensitive-credentials" ? "" : cleanText(rawLines.join("\n"), 12_000);
  const kind = routeKind === "other-campus-page" ? pageKind(url, title, safeText) : routeKind;
  const loginRequired = /login|logout|my\.logout/i.test(url) || documents.some((owner) => /anmeldung|log ?in|sign ?in/i.test(`${owner.title} ${owner.body?.innerText || ""}`.slice(0, 1000)));
  const headings = documents.flatMap((owner) => [...owner.querySelectorAll<HTMLElement>("h1,h2,h3")].filter(visible).map((item) => cleanText(item.innerText || item.textContent || "", 180))).slice(0, 30);
  const tables = kind === "sensitive-credentials" || kind === "profile" ? [] : getTables(documents);
  const links = kind === "sensitive-credentials" || kind === "profile" ? [] : getLinks(documents);
  const courseLinks = kind === "sensitive-credentials" || kind === "profile" ? [] : getCourseLinks(documents);
  return {
    ok: true,
    page: {
      url,
      title,
      language: document.documentElement.lang || "unknown",
      kind,
      loginRequired,
      sensitivePage: kind === "sensitive-credentials",
      ...(kind === "profile" && programmeLabel(documents) ? { programme: programmeLabel(documents) } : {}),
      ...(kind === "profile" && studyStartYear(documents) ? { studyStartYear: studyStartYear(documents) } : {}),
      ...(kind === "profile" && curriculumVersion(documents) ? { curriculumVersion: curriculumVersion(documents) } : {}),
      headings,
      text: kind === "sensitive-credentials" ? "Credential page detected. Page content was not collected." : safeText,
      tables,
      links,
      courseLinks,
      observedAt: new Date().toISOString(),
    },
  };
}

function normalize(value: string) { return value.toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }

function findKnownRoute(request: RouteRequest) {
  if (location.origin !== "https://campus.aau.at") return { ok: false, error: "Only the AAU Campus origin is available." };
  const aliases = request.aliases.map(normalize).filter(Boolean);
  for (const owner of pageDocuments()) {
    for (const link of owner.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      if (!visible(link)) continue;
      try { if (new URL(link.href).origin !== "https://campus.aau.at") continue; } catch { continue; }
      const label = normalize(link.innerText || link.getAttribute("aria-label") || "");
      if (!label || !aliases.some((alias) => label === alias || label.includes(alias))) continue;
      return { ok: true, label: cleanText(link.innerText || link.getAttribute("aria-label") || "", 180), url: link.href };
    }
  }
  return { ok: false, error: "This link is not visible on the current Campus page. Open the portal overview and try again." };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "CAMPUS_COPILOT_PING") {
    sendResponse({ ok: location.origin === "https://campus.aau.at" });
    return false;
  }
  if (message?.type === "CAMPUS_COPILOT_READ_PLANNER") {
    sendResponse(collectPlannerPage());
    return false;
  }
  if (message?.type === "CAMPUS_COPILOT_FIND_ROUTE") {
    sendResponse(findKnownRoute(message.request as RouteRequest));
    return false;
  }
  return false;
});
