# Implementation status — migration handoff

## Current project state

Campus Copilot V5 is a local Chrome side-panel prototype with two modes: a consented conversational AAU Student Guide and a read-only Semester Planner. This handoff preserves the current implementation and its limitations; it does not claim live AAU or paid-model validation.

## GitHub migration

- The private repository `https://github.com/paulruru/Campus-Copilot` is created on branch `main`; the local `main` branch tracks `origin/main`.
- Source, configuration templates, local knowledge, all three curriculum PDFs, generated curriculum indexes, tests, fixtures, and documentation are pushed. `.env`, browser/student state, dependencies, backups, caches, and generated builds are excluded.
- GitHub's remote `main` was verified against local `HEAD`, and the required curriculum and handoff paths were confirmed in the remote tree.

## Completed features

- The Student Guide understands conversational input through one configured `gpt-6-luna` Responses API request per message after one-time saved consent. It uses local AAU guide facts and structured curriculum evidence as grounding, supports English/German/Russian fallbacks, and does not ask for approval on every answer.
- Recent chat and structured conversation state are stored locally and passed compactly to the model when consent is active. The state covers programme/version, current/target semester, unresolved question, academic preferences, and planner state. Unrelated greetings/guide topics clear active planner intent.
- RAI, IBEC, and DMCC aliases support English, abbreviations, DMC²/DMC2, and relevant Russian labels. The extension reads labelled programme/year/version from the known AAU profile route when needed and caches that information locally for up to 15 minutes.
- The local knowledge base includes AAU navigation, workflows, terminology, and scheduling rules. Three supplied PDFs are included and indexed: RAI 22W.2, IBEC 24W.2, and DMCC 25W.1.
- `knowledge/curricula/verified-recommended-plans.json` contains manually checked appendix tables for all six RAI and DMCC semesters plus block ranges for both IBEC branches. Local semester answers include course facts where the source supports them, ECTS/components, source pages, and applicability caveats. Raw PDF excerpts are not returned as final answers.
- The read-only planner uses known profile/results/LV Anmeldung/Meine LVs routes and same-campus course links from visible offerings. It joins local curriculum candidates, result/registration observations, real groups/times, and user preferences, then runs the local mathematical optimizer.
- Synthetic schedule data is gated behind `CAMPUS_COPILOT_DEVELOPER_MODE=true` and is hidden in normal operation. If current offerings are unavailable, the user receives a preliminary curriculum recommendation without fabricated dates/times/groups.
- Pairing-token validation, loopback binding, input schemas, sensitive-page refusal, no-registration boundaries, local mocked API tests, and developer documentation are present.

## Verification

- Curriculum index: passed; three local PDFs are recognized and unchanged PDF indexes are reused.
- TypeScript typecheck: passed.
- Local test suite: 40 tests passed across 8 files. It includes all six curated semesters for all supported programmes, IBEC range-only warnings, mocked Responses API/context, course-detail parser fixtures, and local schedule optimization.
- Production build: passed; server compiles and the extension bundle is generated under `apps/extension/dist/`.
- The Responses API tests use a local mock. No paid OpenAI API request was made, and the actual model's availability in the user's API project remains unverified.

## Known bugs and incomplete functionality

- **Live AAU integration is not end-to-end verified.** The authenticated portal was not available for a full run. Current routes, visible tables, term data, registration eligibility, groups, and irregular course-detail sessions need confirmation with the student's signed-in Campus account.
- **IBEC branch detection may lose the branch label.** Curated standard and Ljubljana joint data exist, but profile normalization may reduce a branch-specific label to generic IBEC. Verify the profile value and branch-selection path before using joint-programme recommendations.
- **IBEC does not have an exact per-semester LV list.** Its appendix gives semester ranges for whole blocks. The system must not sum block ECTS as a term total or invent course allocations. The 19W PDF needed for some transition students is missing.
- **Profile cache has no account identifier.** It retains only programme/year/version locally for 15 minutes. On AAU account switching, explicitly refresh or clear it before planning.
- **Planner course matching can be incomplete.** Curated rows without a usable ID depend on exact/unique title and type matches in current offerings. Unmatched achievements, ambiguous titles, missing rows, unknown eligibility, and unknown prerequisites must be shown as unresolved, not guessed.
- **Curriculum source caveats remain.** RAI's appendix identifiers differ from its requirements table for Introduction to Robotics (appendix 1.3 vs table 1.4) and Introduction to Artificial Intelligence II (appendix 4.1 vs table 4.2); both are flagged. RAI's 2026 amendment is stated to apply to all students from 2026-10-01. IBEC 24W.2 has a 2026 amendment and a 19W transition rule through 2028-03-31. DMCC 25W.1 applies to starts from winter semester 2025/26.
- **Live model and remaining account balance are unknown.** The user says the remaining OpenAI API budget is limited. Do not infer an exact balance and do not make live requests without explicit authorization.
- **Chrome setup remains manual on the laptop.** The extension must be built/loaded and paired by the user on the destination computer.
- Root `campus-*.cjs` patch scripts are historical artifacts for the retired pre-V5 agent/shared-tools architecture. They are not active package commands and should not be run.

## Next priorities

1. Clone the private GitHub `Campus-Copilot` repository on the laptop.
2. Copy `.env.example` to a local `.env`; do not transfer or commit the desktop `.env`/API key.
3. Install dependencies, run the curriculum indexer, typecheck, tests, and build. Keep API tests mocked.
4. Load the extension in Chrome and test the consent/memory flows and Russian/English conversations.
5. With authorized AAU sign-in, verify the read-only profile/results/offering/course-detail paths and refine only from observed pages/fixtures.
6. Resolve IBEC branch/cohort coverage and source applicability using authoritative documents. Do not invent missing data.
7. Consider a single live model check only after the user explicitly approves use of the limited remaining API budget.
