/* Run in project root after stopping npm run dev. No API calls. */
const fs = require('node:fs');
const path = require('node:path');
const paths = ['apps/extension/src/content.ts','apps/extension/src/main.tsx','apps/extension/manifest.json'];
const originals = paths.map(p => fs.readFileSync(p,'utf8'));
let [c,m,manifestText] = originals.map(s => s.replace(/\r\n/g,'\n'));
function swap(s, old, next) { if (!s.includes(old)) throw Error('Expected source not found: '+old.slice(0,120)); return s.replace(old,()=>next); }
function replaceRe(s, old, next) { if (!old.test(s)) throw Error('Expected source not found: '+old); return s.replace(old,()=>next); }
if (m.includes('CAMPUS_RECONNECT_V1')) { console.log('RECONNECT ALREADY INSTALLED'); process.exit(0); }
// Do not let missing text or one malformed element crash the whole page snapshot.
c = swap(c,'  return value\n    .replace(', '  return String(value ?? "")\n    .replace(');
c = swap(c,'  const id = escaped ? owner.querySelector(`label[for="${escaped}"]`)?.textContent : "";', '  const id = element.id ? Array.from(owner.querySelectorAll<HTMLLabelElement>("label[for]")).find(x => x.htmlFor === element.id)?.textContent : "";');
c = swap(c,'  const escaped = element.id ? (owner.defaultView?.CSS as typeof CSS | undefined)?.escape(element.id) || element.id.replace(/[^\\w-]/g, "\\\\$&") : "";\n','');
c = swap(c,'    if (!visible(element) || element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") continue;', '    try {\n    if (!visible(element) || element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") continue;');
c = swap(c,'    if (items.length >= 100) break;\n  }','    if (items.length >= 100) break;\n    } catch { /* A malformed individual element must not break the whole page. */ }\n  }');
c = swap(c,'chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {',`// Only one listener in this isolated extension world, including when re-injected.
const reconnectWorld = globalThis as typeof globalThis & { campusCopilotListenerV1?: boolean };
if (!reconnectWorld.campusCopilotListenerV1) {
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {`);
c = swap(c,'    sendResponse({ ok: true, ...pageSnapshot(undefined, 500) });',`    try { sendResponse({ ok: true, ...pageSnapshot(undefined, 500) }); }
    catch (error) { sendResponse({ ok: false, error: error instanceof Error ? error.message : "Page snapshot failed." }); }`);
c += '\nreconnectWorld.campusCopilotListenerV1 = true;\n}\n';
// The panel uses the same recovery routine for manual refresh and navigation.
m = replaceRe(m,/      let response: Record<string, unknown> \| undefined;[\s\S]*?      const nextPage = \(response.page \?\? response\) as BrowserPage;/,`      const response = await pingTab(tab.id);
      const nextPage = (response.page ?? response) as BrowserPage;`);
m = replaceRe(m,/  async function pingTab\(tabId: number\): Promise<Record<string, unknown>> \{[\s\S]*?\n  \}(?=\n\n  async function executeBrowserTool)/,`  // CAMPUS_RECONNECT_V1
  async function pingTab(tabId: number): Promise<Record<string, unknown>> {
    let lastError = "No response from Campus page.";
    let injected = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      const tab = await chrome.tabs.get(tabId);
      if (!isCampusUrl(tab.url)) throw new Error("Campus connection: current tab is not on campus.aau.at.");
      try {
        const response = await chrome.tabs.sendMessage(tabId, { type: "CAMPUS_COPILOT_PING" }, { frameId: 0 });
        if (response?.ok) return response as Record<string, unknown>;
        lastError = String(response?.error || "Empty reply from page agent");
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        if (!injected && tab.status === "complete" && /receiving end|could not establish connection|message port closed/i.test(lastError)) {
          injected = true;
          try {
            const current = await chrome.tabs.get(tabId);
            if (!isCampusUrl(current.url)) throw new Error("Campus tab has changed origin.");
            await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content.js"] });
          } catch (e) { lastError = e instanceof Error ? e.message : String(e); }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    throw new Error("Campus connection: " + lastError);
  }`);
m = swap(m,'    const snapshot = await pingTab(tab.id).catch(() => undefined);\n    if (!snapshot) { setActivity("Reload the Campus tab after installing the extension, then try again."); return; }',`    let snapshot: Record<string, unknown>;
    try { snapshot = await pingTab(tab.id); }
    catch (error) { setPageStatus(error instanceof Error ? error.message : String(error)); return; }`);
const manifest = JSON.parse(manifestText);
if (!manifest.permissions.includes('scripting')) manifest.permissions.push('scripting');
const results = [c,m,JSON.stringify(manifest,null,2)+'\n'];
const backup=path.join('.campus-upgrade-backup','reconnect-'+new Date().toISOString().replace(/[:.]/g,'-'));
paths.forEach((p,i)=>{ const dest=path.join(backup,p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,originals[i]); });
paths.forEach((p,i)=>fs.writeFileSync(p,results[i]));
console.log('RECONNECT INSTALLED. Backup: '+backup);
