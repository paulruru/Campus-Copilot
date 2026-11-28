# Editing the AAU knowledge base

These JSON files are intentionally small and editable. Add facts to the relevant file rather than growing a system prompt. Keep official German page labels alongside translations. Include a direct URL only after it has been verified; keep curriculum PDFs and their extracted page-linked data under `curricula/` and `curricula-index/`.

The Student Guide uses `student-workflows.json` for direct, deterministic portal answers, then `aau-navigation.json` for route labels and context. Curriculum questions retrieve only relevant pages and structured rows from the locally generated index. `academic-terminology.json` contains course names and abbreviations. `scheduling-rules.json` contains planner rules. Unknown or uncertain facts should remain marked as such instead of being filled by inference.

Add official PDFs under `curricula/` and run `pnpm curricula:index` from the project root. Source PDF changes and sidecar metadata changes trigger re-extraction; unchanged sources reuse their JSON. Do not use the example URL in `curriculum-sources.json` as a substitute for the student's applicable local version.
