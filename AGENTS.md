# Campus Copilot development context

This file is the durable handoff for future Codex sessions and contributors. Read it before changing the product. The goal is to continue the current implementation, not to revive the retired autonomous-agent architecture or redesign the interface.

## Product vision and latest user feedback

Campus Copilot is an AAU-specific, local Chrome side panel that should feel like a normal multilingual conversational assistant while grounding academic answers in AAU facts. Its two primary modes are **Student Guide** and **Semester Planner**.

The latest user feedback rejected a rigid keyword FAQ and requested these fixes:

- Understand casual language, typos, multilingual requests, greetings, multiple related questions, and follow-ups.
- Use the configured inexpensive OpenAI model automatically after a one-time consent choice. Do not prompt for each ordinary answer. Respect withdrawal.
- Carry recent conversation and structured academic state forward. If a student asks for first-semester courses, is asked for a programme, and replies “Robotics”, answer the original question immediately.
- Read programme/year/curriculum details from the authenticated AAU profile when needed; do not open a browser agent for general guidance.
- Answer semester questions from verified local curriculum tables with names, types, components, ECTS, requirement status, totals, applicability caveats, and source pages. Never display raw PDF retrieval excerpts as a final answer.
- Never create fictional schedules in normal use. If real offerings are unavailable, give a clearly labelled curriculum recommendation without dates, groups, or times.
- Route guide, curriculum, personal academic, planning, and schedule-refinement requests from natural language. A greeting must not start programme selection; a refinement such as “Friday should also be free” should reuse active planner data.
- Preserve language consistency and official German portal labels/course titles.
- Complete the deterministic, read-only planner and mathematical optimizer without submitting registrations.

The acceptance scenarios to preserve are: (A) Russian greeting → onboarding → Wi-Fi guidance; (B) ask for first-semester courses, then reply “Robotics” and get the original answer; (C) IBEC semester two with the source's range-only caveat; (D) plan for 25 ECTS with Wednesdays free, then refine to Fridays too using real AAU offerings and reuse the data. The current suite covers relevant server/context and optimizer behavior with mocks and fixtures, but does not automate the full extension conversation or a signed-in AAU session. Do not claim the live scenarios pass until those runs have actually been performed.

## Architecture

- `apps/extension/` is the Manifest V3 Chrome side panel. `src/main.tsx` owns chat, consent, saved local conversation state, mode routing, planner state, and the dedicated read-only Campus tab workflow. `src/content.ts` reads only visible page facts and omits sensitive page data. `src/background.ts` handles extension background responsibilities. The production extension is built to `apps/extension/dist/`.
- `apps/server/src/index.ts` is the loopback-only Express API. The extension pairs with a fresh random token printed at server startup; never commit or paste pairing tokens. The server calls the configured Responses API model only when chat consent is true. `OPENAI_BASE_URL` exists for local mocked Responses API tests.
- `packages/student-guide/` contains AAU navigation/workflow knowledge, terminology, language detection, answer fallbacks, and mode classification. Files in `knowledge/` are editable local sources, not a substitute for conversational understanding.
- `packages/curriculum/` indexes local PDFs, selects a curriculum by recognized programme/version/cohort, answers structured semester questions, and prepares curriculum-backed planner rows.
- `packages/semester-planner/` extracts visible offerings, positive-result candidates, registrations, and linked detail-page meeting times. It parses only explicit table evidence.
- `packages/scheduler/` runs the mathematical schedule optimizer locally. Unknown eligibility and prerequisites are not assumed to be satisfied.
- `knowledge/curricula/` contains the source PDFs and `verified-recommended-plans.json`, a manually checked structured appendix dataset. `knowledge/curricula-index.json` and `knowledge/curricula-index/` are generated local text/table indexes; rebuild with `pnpm curricula:index` after changing a PDF or indexer.
- `fixtures/` and `tests/` contain local fixtures and the mocked API coverage. Tests must never call the real OpenAI API.

## Supported programmes and source facts

- **RAI — Robotics and Artificial Intelligence:** `robotics-ai.pdf`, version 22W.2, effective 2022-10-01, initial applicability from winter semester 2022/23, with a 2026 amendment effective 2026-10-01.
- **IBEC — International Business and Economics:** `ibec.pdf`, version 24W.2, effective 2024-10-01, with a 2026 amendment. The PDF allows some students on older version 19W to continue through 2028-03-31, but the 19W PDF is not supplied. The appendix gives semester ranges for whole subject blocks, not an exact LV-by-LV list for every semester. It has a standard branch and a University of Ljubljana joint-programme branch.
- **DMCC — Digital Media, Culture, and Communication:** `dmcc.pdf`, version 25W.1, applicable to students starting from winter semester 2025/26. Students choose two of the three named bound-elective tracks.

Programme aliases include RAI, Robotics/Robotics and Artificial Intelligence and Russian robotics aliases; IBEC/International Business and Economics and Russian international-business aliases; DMCC, DMC2/DMC² and Russian digital-media aliases. Preserve alias recognition in `packages/curriculum/src/programmes.ts` and tests.

All recommendations are non-binding. The RAI appendix uses 1.3 for Introduction to Robotics where the requirement table says 1.4, and 4.1 for Introduction to Artificial Intelligence II where the requirement table says 4.2. These discrepancies are recorded and must remain flagged, not silently normalized. IBEC ECTS in the appendix are block totals and must not be summed as a named semester workload. Do not merge source versions or infer missing cohort applicability.

## Modes and conversation memory

Student Guide questions use local AAU knowledge and structured curriculum evidence. With saved consent and a configured key, one bounded Responses API request is made for each guide message so the model can understand natural wording and produce the response. Without consent/key, use the localized local fallback. There is no per-answer consent prompt.

The extension persists up to 40 displayed messages and sends at most 10 compact recent turns. `ConversationState` stores programme, curriculum version, current/target semester, unresolved question, academic preferences, and active planner/schedule summary. Clear `plannerActive` for unrelated guide questions and greetings. Preserve `lastUnresolvedQuestion` when the programme is unknown; resolve it when the user supplies a programme.

Recognize programme aliases from current text and context. When programme or cohort data is required and the cache is missing or stale, the extension opens only the known `Meine Visitenkarte` URL in its dedicated background tab and reads the labelled programme, study-start year, and curriculum version. The local cache lasts up to 15 minutes. Do not read unrelated personal fields.

## Read-only Campus workflow

Use targeted, known AAU routes only: the Visitenkarte profile, Meine Prüfungsleistungen, LV Anmeldung, and Meine LVs. Course-detail navigation may follow only same-campus URLs extracted from visible offering rows. Read visible tables/headings through the content script; never click, submit, register/deregister, change a setting, or run an arbitrary autonomous navigation loop. Do not use the user's active tab as a navigation surface. Do not browse for general guide questions.

Grades, live page tables, login material, Wi-Fi credentials, and other personal portal data stay local and must never enter model input. The model may receive only relevant compact local guide/curriculum facts and consented recent conversation. If a page is a credential/sensitive page, refuse to collect it.

Planner data should be joined in this order: read profile → load applicable local curriculum → read visible positive-result candidates and registrations → read LV Anmeldung offerings and course links → read linked detail-page group/time tables → prepare selected curriculum rows → solve locally with explicit preferences. If offerings are unavailable or unpublished, return a preliminary academic recommendation only. Do not substitute the developer fixture. The `/api/schedule/demo` endpoint must remain hidden unless `CAMPUS_COPILOT_DEVELOPER_MODE=true` is deliberately set for a developer/test run.

## API budget and test discipline

The user says the remaining OpenAI API balance is limited. The exact account balance is unknown; do not guess it. Avoid all unnecessary calls. Do not run `pnpm api:check`, call the live Responses API, increase reasoning effort, or raise token/spend limits unless the user explicitly authorizes the spend. Current conservative defaults are `gpt-6-luna`, low reasoning, max 450 output tokens, estimated task cap `$0.002`, and local session cap `$0.10`.

For API tests, run a local mock server and set a test `OPENAI_BASE_URL` plus a dummy key only in the child test process. `pnpm test` must not consume API credits. Do not print or inspect `.env` contents. `.env` and pairing tokens are local secrets and must never be staged, uploaded, or added to documentation.

## Development commands

Use Windows PowerShell from the project root:

```powershell
Set-Location D:\1
pnpm install --frozen-lockfile
pnpm curricula:index
pnpm typecheck
pnpm test
pnpm build
pnpm dev
```

`pnpm dev` starts the local API and extension watcher. Load `apps/extension/dist/` with Chrome **Load unpacked**, then pair using the token printed in the local terminal. `PORT` defaults to 4317; the extension currently targets that port. `pnpm api:check` sends one real API request and is not a routine check.

## Known bugs, limitations, and unfinished work

- **No live Campus end-to-end validation:** route destinations, authentication state, current table headers, group eligibility, term dates, and course-detail layout have not been validated in an authenticated session. Existing course-detail parsing tests use realistic fixtures, not captured live pages. Adjust parsers only after inspecting explicit visible read-only evidence.
- **IBEC branch resolution:** both branches are stored, but branch selection depends on “Ljubljana” surviving in the programme string. Programme normalization may reduce a profile label to the generic IBEC name; confirm the actual profile label and branch-selection flow before relying on the joint-programme data.
- **IBEC term plan granularity:** no exact per-semester allocation is supplied. Do not invent one or present the block totals as semester totals. The exact IBEC planner path remains preliminary/limited until an authoritative LV-level allocation is available.
- **Profile cache/account switching:** the 15-minute cache stores programme/year/version but no account identifier, to avoid collecting unrelated identity data. If a user switches Campus accounts, clear/re-read the cache before planning.
- **Course matching:** selected curriculum rows need IDs or exact/unique title/type matches to observed offerings. Variants, ambiguous titles, missing live rows, unknown eligibility, and prerequisites can leave courses unplanned; surface the uncertainty rather than guessing.
- **Curriculum cohort coverage:** only the three listed PDFs are present. In particular, the IBEC 19W PDF is missing. The RAI PDF says its 2026-10-01 amendment applies to all students; confirm the amendment's effect. Review IBEC's amendment/transition rules against the cohort. DMCC 25W.1 must not be assumed for pre-2025/26 starters.
- **RAI source mismatch:** the two appendix/requirements-table numbering differences above are source inconsistencies and remain explicitly flagged.
- **Live model verification:** no paid request has verified that `gpt-6-luna` is enabled in the user's API project. Keep model tests mocked and the key private.
- **Extension manual setup:** the built extension has not been installed in Chrome on the destination laptop. The user must load it and pair it there.
- Root `campus-*.cjs` files are historical one-off patch scripts for the retired pre-V5 agent/shared-tools layout. They are not npm scripts and some reference files that no longer exist. Do not execute them during normal development.

## Next priorities for the laptop session

1. Clone the private `Campus-Copilot` repository and recreate `.env` locally from `.env.example` without copying the desktop key.
2. Install dependencies, rebuild the curriculum index, run typecheck/tests/build, and load the extension in Chrome.
3. Verify the consent flow and A/B/C conversational scenarios with the local mock; do not use paid API calls.
4. With the user's authorized AAU sign-in, validate known routes and actual read-only Campus table/detail layouts, then refine fixture-backed parsers and planner matching as required.
5. Confirm IBEC branch/cohort selection and source applicability; request the missing authoritative version/allocations rather than inferring them.
6. Only if the user explicitly authorizes the limited API spend, run a single controlled live model check.
