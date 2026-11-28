/* Campus Copilot: verified-by-student navigation hints + automatic home return. Run from project root. */
const fs = require('node:fs');
const path = require('node:path');
const files = new Map();
const originals = new Map();
const load = p => { const s = fs.readFileSync(p, 'utf8'); originals.set(p,s); files.set(p,s.replace(/\r\n/g,'\n')); return p; };
function edit(p, before, after) { const s=files.get(p); if (!s.includes(before)) throw Error('Expected code not found in '+p+': '+before.slice(0,100)); files.set(p,s.replace(before,()=>after)); }
function re(p, before, after) { const s=files.get(p); if (!before.test(s)) throw Error('Expected code not found in '+p+': '+before); files.set(p,s.replace(before,()=>after)); }
const a=load('apps/server/src/agent.ts'), c=load('apps/extension/src/content.ts'), m=load('apps/extension/src/main.tsx'), t=load('packages/shared/src/tools.ts');
if (!files.get(a).includes('CAMPUS_CURRICULUM_ROUTE_V1')) {
  edit(a,'Use finish_task when the task is complete or safely blocked.',`Use finish_task when the task is complete or safely blocked.
CAMPUS_CURRICULUM_ROUTE_V1 — AAU navigation knowledge supplied by a student. For questions about a student's curriculum, first-semester subjects, remaining requirements, or semester planning, use this concrete read-only workflow rather than browsing randomly:
1. Navigate to https://campus.aau.at/sp/ctl/visitenkarte (Meine Visitenkarte) to identify the student's actual degree programme and curriculum version where available. Inspect the page and links. Do not assume that the degree is Robotics and Artificial Intelligence or infer the semester from the current date alone. Reuse already verified profile facts when still applicable.
2. Navigate to https://campus.aau.at/ and find LV Anmeldung using get_links or inspect_page. Open its observed link. The route supplied by the student for Robotics and Artificial Intelligence is https://campus.aau.at/navmenu/studien.jsp?stpkey=740&switchcontent=lvliste (740 is programme-specific; do not use it for other degrees without evidence). On the LV Anmeldung page select the student's actual degree programme and open its subpage showing the course list.
3. At the TOP of that programme course-list page, inspect the degree title, curriculum/version links, PDF links and breadcrumb. Use get_links with query Curriculum, Studienplan, PDF, Mitteilungsblatt or the degree name if query is supported, otherwise get_links without arguments. Links may be represented by icons or the programme name rather than the literal word PDF. If the programme title leads to another detail page, follow it and inspect its links. Use extract_pdf_text with the actual official PDF href, including links on www.aau.at. Do NOT navigate the campus browser to external PDF URLs; read them via the PDF tool.
4. Example only: for Robotics and Artificial Intelligence, a PDF supplied by the student is https://www.aau.at/wp-content/uploads/2022/02/Mitteilungsblatt-2021-2022-11-Beilage-2.pdf . Use the exact programme/version link found in the portal if it differs. Verify the curriculum version before treating its requirements as applicable. The PDF describes the study plan, modules and recommended semester courses, not necessarily current real teaching times.
5. If a PDF is not in the first result, search the links again by degree name and curriculum terms, inspect the programme detail page, and try the official public curriculum catalogue (if the public-page tool is available). Do not ask the student to find a PDF until the concrete routes above have been tried. Report what was actually attempted if still blocked.
6. For schedule planning, check completed courses and actual current-semester offerings, groups, dates and eligibility separately. Use the extracted PDF study plan to decide which courses belong in the plan. Never infer a recommended semester from course catalogue rows alone, or claim an unverified plan is valid. Preserve all confirmation gates for registrations and other changes.
For ordinary questions unrelated to curricula, do not run this entire workflow. Do not repeat a route that already yielded the required evidence.`);
  // Allow the existing PDF reader to read public official AAU PDF links, without expanding browser control.
  if (!files.get(a).includes('function officialPublicUrl(')) {
    edit(a,'export async function extractPublicPdf(url: string): Promise<string> {\n  if (!isApprovedCampusUrl(url)) throw new Error("PDF downloads are limited to https://campus.aau.at.");',`export async function extractPublicPdf(url: string): Promise<string> {
  const parsed = new URL(url);
  const publicAau = parsed.protocol === "https:" && !parsed.username && !parsed.password && ["www.aau.at", "aau.at"].includes(parsed.host);
  if (!isApprovedCampusUrl(url) && !publicAau) throw new Error("PDF downloads are limited to official AAU origins.");`);
  }
  if (files.get(t).includes('Download and extract text from a public PDF hosted on campus.aau.at. No cookies or authentication headers are sent by the backend.')) edit(t,'Download and extract text from a public PDF hosted on campus.aau.at. No cookies or authentication headers are sent by the backend.','Read a public official PDF hosted on campus.aau.at, www.aau.at or aau.at. Pass the actual curriculum PDF href from get_links. No cookies or authentication headers are sent.');
  // Keep the old interface compatible; prioritize document links and include labels from icons/title.
  re(c,/function getLinks\([^\n]*\) \{[\s\S]*?\n\}(?=\n\nfunction getTables)/,String.raw`function getLinks(query = "", offset = 0) {
  const links = pageDocuments().flatMap((owner) => [...owner.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(visible).map((link) => ({
    text: cleanText([link.innerText, link.getAttribute("aria-label"), link.title, ...Array.from(link.querySelectorAll("img")).map(img => img.alt || img.title)].filter(Boolean).join(" "), 250),
    href: link.href,
    frameUrl: owner.defaultView?.location.href || location.href,
  })).filter(link => { try { const u = new URL(link.href); return !u.username && !u.password && ["https://campus.aau.at", "https://www.aau.at", "https://aau.at"].includes(u.origin); } catch { return false; } }));
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const value = (link: { text: string; href: string }) => (link.text + " " + link.href).toLowerCase();
  const score = (link: { text: string; href: string }) => /curricul|studienplan|mitteilungsblatt|\.pdf(?:[?#]|$)/i.test(value(link)) ? 1 : 0;
  const matches = terms.length ? links.filter(link => terms.some(term => value(link).includes(term))) : links;
  return matches.sort((a,b) => score(b)-score(a)).slice(offset, offset+80);
}`);
}
if (!files.get(m).includes('CAMPUS_RETURN_HOME_V1')) {
  edit(m,'    let currentTab = tabId;',`    let currentTab = tabId;
    // CAMPUS_RETURN_HOME_V1
    let completedNormally = false;
    let requiresAuthentication = false;
    let streamFailed = false;`);
  edit(m,'      if (eventName === "authentication_required") setInterruptedPrompt(activePromptRef.current);',`      if (eventName === "authentication_required") {
        requiresAuthentication = true;
        setInterruptedPrompt(activePromptRef.current);
      }`);
  edit(m,'      if (eventName === "final") {','      if (eventName === "final") {\n        completedNormally = true;');
  edit(m,'      if (eventName === "error") {','      if (eventName === "error") {\n        streamFailed = true;');
  edit(m,'      if (buffer.trim()) await handleEvent(buffer);',`      if (buffer.trim()) await handleEvent(buffer);
      if (completedNormally && !requiresAuthentication && !streamFailed && !abort.signal.aborted) {
        try {
          const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (active?.id === currentTab && isCampusUrl(active.url) && active.url !== "https://campus.aau.at/") {
            const snapshot = await pingTab(currentTab);
            const current = (snapshot.page ?? snapshot) as BrowserPage;
            if (!current.loginRequired && !abort.signal.aborted) {
              const [stillActive] = await chrome.tabs.query({ active: true, currentWindow: true });
              if (stillActive?.id === currentTab && stillActive.url === active.url && !abort.signal.aborted) {
                setActivity("Returning to Campus home…");
                await chrome.tabs.update(currentTab, { url: "https://campus.aau.at/" });
                await waitForTab(currentTab);
                await pingTab(currentTab);
              }
            }
          }
        } catch (error) { console.warn("Campus Copilot: could not return home", error); }
      }`);
}
const changed=[...files].filter(([p,s])=>s!==originals.get(p).replace(/\r\n/g,'\n'));
if (!changed.length) { console.log('CURRICULUM + RETURN HOME ALREADY INSTALLED'); process.exit(0); }
const backup=path.join('.campus-upgrade-backup','curriculum-home-'+new Date().toISOString().replace(/[:.]/g,'-'));
for(const [p] of changed){const dest=path.join(backup,p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,originals.get(p));}
for(const [p,s] of changed) fs.writeFileSync(p,s);
console.log('CURRICULUM + RETURN HOME INSTALLED. Backup: '+backup);
