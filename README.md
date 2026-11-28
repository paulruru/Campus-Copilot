# Campus Copilot V5

Campus Copilot is a local Chrome side-panel prototype for AAU students. It has two primary modes:

- **Student Guide** is a multilingual conversational assistant for AAU Campus navigation and curriculum questions. After one-time consent, the configured low-cost OpenAI model receives the current message, up to 10 recent chat messages, compact conversation state, relevant local guide facts, and matching structured curriculum evidence. With consent off or no API key, local answers remain available.
- **Semester Planner** reads selected AAU Campus data in a dedicated background tab, combines observed course offerings with the applicable local curriculum and result candidates, and runs the mathematical timetable optimizer locally. All browsing is read-only; the student completes registration manually.

General guidance does not launch a browser agent. Normal operation never uses fictional course offerings or synthetic timetables.

## Windows installation and startup

Requirements: Windows 10/11, Node.js 20.19+ (or 22.12+), pnpm 9+, and Chrome with Manifest V3 side-panel support.

Open PowerShell and run:

```powershell
Set-Location D:\1
pnpm install --frozen-lockfile
Copy-Item .env.example .env
```

Edit `.env` only if needed. `OPENAI_API_KEY` is optional for local guide and planner functionality; add your own key only if you want consented model answers. The key is read by the local service, never bundled into Chrome, and `.env` is ignored by Git. Available API balance is limited; do not run the live API check as part of normal development.

Index the supplied local curriculum PDFs, then check and build the project:

```powershell
pnpm curricula:index
pnpm typecheck
pnpm test
pnpm build
```

Start development mode:

```powershell
pnpm dev
```

This starts the local service and watches the extension build. Keep the terminal open; it prints a pairing token. In Chrome, open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose:

```text
D:\1\apps\extension\dist
```

Open the Campus Copilot side panel, paste the pairing token into Settings, then choose the initial OpenAI consent setting. Sign in to AAU through the normal Campus page before using the planner. The default `PORT` is 4317 because the extension targets that loopback port; changing only `PORT` will break the connection.

Useful commands:

- `pnpm dev` — run the server and extension watcher.
- `pnpm dev:server` — run only the local server.
- `pnpm dev:extension` — watch/build only the extension.
- `pnpm build` — compile the server and produce the extension build.
- `pnpm curricula:index` — rebuild or reuse the local PDF index; no network/API request.
- `pnpm typecheck` and `pnpm test` — local checks; tests use mocked/local data.
- `pnpm api:check` — makes a real Responses API request. Do not run without explicit budget approval.

## Project layout and local knowledge

- `apps/extension/` — Manifest V3 side panel, background worker, and read-only Campus content reader.
- `apps/server/` — loopback-only Express API, pairing-token check, guide context, curriculum query, and planner endpoints.
- `packages/student-guide/` — AAU portal guidance, terminology, language detection, and intent classification.
- `packages/curriculum/` — local PDF indexing, version selection, aliases, structured semester answers, and planner-row preparation.
- `packages/semester-planner/` — conservative extraction of visible course, result, registration, and schedule data.
- `packages/scheduler/` — deterministic mathematical optimizer for courses, components, groups, times, ECTS, and preferences.
- `knowledge/` — editable AAU navigation/workflow/rule JSON, source PDFs, curated study plans, and generated curriculum index.
- `fixtures/` and `tests/` — local test fixtures, including a mocked Responses API.

Supported programmes and local source versions:

- Robotics and Artificial Intelligence (**RAI**), PDF `knowledge/curricula/robotics-ai.pdf`, version **22W.2**.
- International Business and Economics (**IBEC**), PDF `knowledge/curricula/ibec.pdf`, version **24W.2**.
- Digital Media, Culture, and Communication (**DMCC / DMC²**), PDF `knowledge/curricula/dmcc.pdf`, version **25W.1**.

`knowledge/curricula/verified-recommended-plans.json` holds manually checked semester tables and source caveats. `knowledge/curricula-index.json` and `knowledge/curricula-index/` are generated locally by `pnpm curricula:index`. Keep the supplied PDFs and curated JSON together; do not replace an exact source/version with a different curriculum without reviewing the data.

The RAI PDF appendix differs from its requirements table on two identifiers; the app records and flags both. IBEC's appendix shows ranges for subject blocks, not a full LV list per semester; no exact semester total is inferred. It has standard and Ljubljana joint-programme branches. DMCC students choose two of three bound elective tracks. Recommended sequences are guidance, not binding requirements. RAI and IBEC list amendments effective 2026-10-01; IBEC also contains a transition rule for some students under version 19W through 2028-03-31, but that older PDF is not supplied.

## Read-only planner and privacy boundaries

For a planning request that needs academic context, the extension reads the programme and labelled study-start year/curriculum version from **Meine Visitenkarte**, then uses known read-only routes for **Meine Prüfungsleistungen**, **LV Anmeldung**, and **Meine LVs**. It follows only same-campus course links observed in visible offering rows and reads those course-detail pages for real groups and times. It does not perform arbitrary navigation loops, click page controls, submit forms, register/deregister, change settings, or reveal credentials.

Course rows are matched to live offering observations by ID or title/type. Unmatched results remain review candidates. Unknown eligibility and prerequisites are not treated as satisfied. If offerings for a selected term are missing or unpublished, the assistant may provide a preliminary curriculum recommendation but must not invent groups, dates, or times. The optimizer runs locally. The developer-only synthetic endpoint is disabled unless `CAMPUS_COPILOT_DEVELOPER_MODE=true` is deliberately set.

The model does not receive live Campus page tables, grades, login information, Wi-Fi credentials, or full curriculum PDFs. Conversation history and profile summary stay in local extension storage; with consent, only compact recent chat and relevant academic/AAU facts may be sent for an answer. Consent can be withdrawn in Settings.

## Current limitations

- No authenticated, end-to-end run against the live AAU Campus portal has been completed. Actual table and course-detail layouts, route access, group eligibility, and irregular sessions still need read-only validation with a signed-in account.
- The curriculum data is verified against the supplied PDFs, but source/cohort applicability, amendments, transitions, prerequisites, equivalencies, and current LV cards must be confirmed for each student.
- IBEC does not provide exact per-semester LV allocation in its appendix. Resolve the student's study branch (standard or Ljubljana joint programme) before relying on branch-specific planning.
- RAI's appendix numbering differences are preserved and flagged rather than silently corrected.
- The configured model ID is `gpt-6-luna`, but API-project availability and remaining account balance have not been verified. No paid API request is made by `pnpm test`; no live API call should be made without explicit budget authorization.
- The extension has been built but must be loaded and paired in Chrome on the destination computer.

This is a local prototype, is not AAU-endorsed, and is not ready for public deployment without university authorization, privacy review, and live validation.
