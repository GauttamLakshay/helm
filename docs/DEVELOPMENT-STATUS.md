# Development status

- Phase 1 landed at `707937c`. More → Evolve supports local text knowledge and encrypted backups. No AI automatically reads these entries. The serialized library limit is about 64 MiB per project.
- Phase 2A adds Team → AI access. Off applies globally or per project. Existing relay Ask, Turbo, Reserve and project budget controls remain separate. Per-profile budgets and individual Ask settings are future work.
- Verification at 2A included TypeScript, production build, 71 Vitest tests and a Linux Electron UI check of project and global switches across a reload. Real paid providers and native Windows execution were not tested.
- Next up are account profiles and optional local intelligence. Automated discovery, skill synthesis, community packs and independent experiments remain planned.

Update this file after each milestone with the actual scope, test results, limitations and next owner.
