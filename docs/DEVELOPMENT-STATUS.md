# Development status

- Phase 1 landed at `707937c`. More → Evolve supports local text knowledge and encrypted backups. No AI automatically reads these entries. The serialized library limit is about 64 MiB per project.
- Phase 2A adds Team → AI access. Off applies globally or per project. Existing relay Ask, Turbo, Reserve and project budget controls remain separate. Per-profile budgets and individual Ask settings are future work.
- Verification at 2A included TypeScript, production build, 71 Vitest tests and a Linux Electron UI check of project and global switches across a reload. Real paid providers and native Windows execution were not tested.
- Phase 3 preview adds local project reviews, matching lesson excerpts in Build options, a device-wide design preference and a manual Hand off prompt. Users choose what to save and share. There is no background training or automatic prompt injection.
- Verification for this preview included TypeScript, production build, 77 Vitest tests and Linux Electron. An offline expense app exercised saving and forgetting a style, recording a manual check, saving a lesson, copying a handoff and resurfacing the lesson with the original prompt intact. Native Windows execution and paid providers remain untested.

- Project skills add Markdown import, six editable starters, note copying, task matching and one editable user rating per skill and work item. Both MCP clients expose temporary, read-only skill lookup. Keyword relevance and tie-breaking feedback are local heuristics. Actual effects on build quality and provider quota remain unmeasured.
- Skills verification included 89 passing tests, typecheck, production build and Linux Electron. A real local relay client read an approved excerpt and returned no results after both individual and project-wide revocation. Windows ZIP integrity was checked. Native Windows execution and live provider inference remain untested.
- Phase 4 adds desktop-only discovery across 10 public sources and an optional GitHub skills repo. Local keyword ranking, optional daily scans, dismissal, recovery after unavailable sources and review before import work independently of the AI providers. This release checks selected catalogs. Broader feed ingestion, automatic quality evaluation, skill synthesis and permitted media analysis remain planned.
- Verification included typecheck, production build, 99 passing tests and Linux Electron using real public sources. The live scan parsed 1,745 entries across 10 sources, then reviewed and saved one Three.js skill and one reference into a disposable project. Automatic timing was tested with a simulated clock. Windows package integrity was verified without native execution.
- The other workstream owns account profiles and optional local intelligence. Keep sharing permissions and imported content separate.

Update this file after each milestone with the actual scope, test results, limitations and next owner.
