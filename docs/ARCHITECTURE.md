# Implementation map

Read the source before relying on the older [planning document](../ARCHITECTURE.md). The desktop shell uses Electron, React and TypeScript. Main and preload expose typed IPC from `src/shared/ipc.ts`. SQLite, orchestration and the loopback bridge live under `src/backend`.

## Phase 2A contract

- `svc.availability(projectId)` returns provider and advertised host switches. `svc.setAvailability(projectId, 'global' | 'project', target, off)` is the desktop mutation path. Do not expose mutation through model tools.
- `db.availability.blocked(projectId, target)` checks both scopes. `db.availability.require(projectId, target)` throws on denial. Use the latter immediately before new execution paths. Read state from SQLite each time. Global and local settings survive independently.
- ProviderRegistry guards direct runs and propagates cancellation through abort signals. LocalRelay enforces both the relay switch and the selected host. With restrictions active, channel-only jobs use identified eligible workers or stay in memory for manual reply. Native queue updates cancel outstanding assignments and reject late results.
- Known Claude API and agent aliases share a switch. Codex and the OpenAI API are separate. A custom worker is trusted to advertise its real host. Helm cannot identify arbitrary programs behind unrelated aliases or stop external work outside its control.
- `db.evolve` stores the project library separately from agent memory. Evolve backups cover only its entries. Do not silently add credentials, account configuration or permissions to portable exports.

Run `tests/availability.test.ts` alongside the relay, native queue and Evolve suites after any dispatch change.

## Experience preview

- `src/backend/experience.ts` derives reviews from existing build records and aggregates finished workflow outcomes by project. Only complete reported counts are shown as token totals. Simulations are labeled. The ten most frequent provider, model and simulation groups are shown per workflow.
- Saving a review goes through the Evolve entry editor. The source starts with a topic marker from `src/shared/experience.ts`. The marker is editable metadata for local suggestions only. Treat all entries as untrusted, including entries restored from backups. Matching returns at most three 500-character excerpts from the active project.
- `personal_look` stores one validated device preference in SQLite with the title cleared. Forget removes the row. Project backup and restore leave it alone.
- `src/backend/project-handoff.ts` validates note IDs, timestamps and project membership when preparing a preview. Redaction runs before clipping. The renderer copies only the preview on request. No assistant call, file transfer, account change or automatic dispatch occurs. See `tests/experience.test.ts`.

## Project skills

- `src/backend/skills.ts` ranks Evolve Skill entries by keyword matches in the title and first 1,600 characters. Title hits weigh three times body hits. A smoothed fraction of helpful ratings breaks ties. The editor preserves full Markdown as plain text. Match excerpts are filtered through SecurityGuard before clipping. Review before sharing because filtering is incomplete.
- `skill_results` ties one user verdict to a skill ID and saved build or terminal workflow ID. Rating writes validate both against the project in a transaction. Edits changing the digest clear previous scores. Deletion cascades. No rating is inferred from automated checks or imported through backup.
- The desktop connection uses a temporary SQLite table for one-hour grants. The main process checks the approved preview against the saved entry. The bridge searches approved text only, checks expiry, content digest, project and assistant settings, and returns at most three untrusted references. Only the desktop can grant or revoke. A client using the shared desktop bridge credential is trusted to report its caller label and project accurately. Do not use that label as proof of identity.
- The project-bound Local Relay client and the workspace-bound universal MCP server call the authenticated loopback route `POST /v1/skills`. Ambiguous or unknown project mappings fail closed. There is no offline database fallback. The project password, files, source metadata, rating counts and unshared entries are outside the response.

## Phase 4 discovery

- The desktop main process owns network access. The renderer supplies source IDs, optional GitHub repository name and local topics over main-frame IPC. There is no discovery mutation or raw network endpoint in the assistant bridge.
- `discovery-feeds.ts` builds fixed HTTPS requests for selected indexes and validated GitHub repository names. Redirects are rejected, credentials omitted, time limited to 12 seconds and decoded response size limited to 768 KiB per index or 256,000 bytes per preview. Only the five skill catalogs and an optional public repository support Markdown retrieval. A preview must match the listed Git blob ID. This checks correspondence with the index and says nothing about publisher trust.
- `Discovery` in `src/backend/discovery.ts` owns the project-scoped SQLite inbox. The scheduler handles four due projects per tick and reuses downloaded public index buffers within a batch. Two workers process a project's sources. Duplicate scans coalesce. Closing the database or deleting a project aborts scans. Disabling automatic checks keeps manual checking available.
- Ranking uses optional interest keywords and selected local signals from three builds and three reviews. Title matches and specific interests receive greater weight. Only the top 24 active suggestions per source remain in the inbox. The For you view mixes up to 12 suggestions with at most three per channel. Prior source fingerprints distinguish new entries from changes in ranking. Skill identity follows the Git blob and resource identity follows the normalized URL. Failure retains prior suggestions for that channel.
- Only a user-approved draft reaches `db.evolve.save`. Saving a skill or link adds it to backups. Discovery settings, inbox, source reports and dismissed suggestions stay separate. New skill versions require a fresh review. No crawler, generation, model training or automatic execution is involved.

## Phase 5 Skill Forge

- `src/shared/forge.ts` defines the structured Forge fields, deterministic Markdown compiler/parser, static lint rules, pure sample-output case evaluator (`contains`, `contains_all`, `not_contains`, `manual`), verification states (`unverified`, `user_reviewed`, `checks_passed`, `evidence_linked`) and bounded LCS line diff.
- `SkillForge` in `src/backend/forge.ts` adds three SQLite tables without duplicating active skills: `skill_revisions` (immutable history linked to `evolve_notes.id` with `ON DELETE CASCADE`), `skill_drafts` (private pending drafts and pending revisions) and `skill_revision_results` (per-revision feedback archive). `evolve_notes` remains the single source of truth for approved active skills so `SkillStore.find`, Build/Hand off suggestions and `helm_skills` stay unified.
- Pending drafts never enter `evolve_notes` and are invisible to `SkillStore.find` and `POST /v1/skills`. `SkillStore.rate` mirrors writes to `skill_revision_results` inside the same transaction so `skill_reset` clearing `skill_results` never erases historical ratings. Direct edits via `db.evolve.save` snapshot outgoing ratings and record a new immutable revision through `EvolveForgeHook`.
- Approval checks `confirmReviewed`, optimistic draft timestamp (`expectedUpdatedAt`), `baseRevisionId` (for revisions), project ownership, 64 MiB library bounds and blocking lint errors (`missing_title`, `missing_steps`, `duplicate_exact`, `likely_secret`). Approving a revision or rolling back archives outgoing ratings, clears `skill_results`, terminates any active `shared_skills` grant and records a new immutable revision. Rollback never transfers scores or revives sharing.
- `evolve-backup.ts` reads both `HELM-EVOLVE-1\n` (v1) and `HELM-EVOLVE-2\n` (v2). Projects with Forge revisions write v2 containing `entries` and `skillRevisions` provenance/history/cases while excluding ratings, private drafts and active sharing grants. Restore skips exact duplicates, keeps conflicting versions separate and never overwrites local revision history.
- Main-frame desktop IPC handlers expose Forge operations under `src/main/index.ts`. No Forge mutation endpoint is exposed on the assistant bridge or MCP connectors, and `helm_skills` continues returning only `{ untrustedReferences: [{ title, excerpt }] }`.
