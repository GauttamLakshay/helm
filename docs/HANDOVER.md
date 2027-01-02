# Helm development handover

Helm is a local desktop workshop for people who want to build with the assistants they already use. Start with [the product direction](VISION.md), [the roadmap](ROADMAP.md) and the [existing app guide](../README.md). Read [the implementation map](ARCHITECTURE.md) before modifying the dispatch paths. Keep the [status](DEVELOPMENT-STATUS.md) up to date.

## Split for Phase 2

The first workstream includes provider and host Off switches, project reviews, handoff, project skills and internet discovery. Use at most one patch below, only for changes you are missing. Inspect it first and use `git am -3 /path/to/file.patch` on a clean integration branch. Preserve existing work and never force-push.

| Already present | Patch to apply |
| --- | --- |
| Phase 1 at `707937c` | `Helm-Through-Discovery.patch` |
| Phase 2A at `7bcfc2f` | `Helm-After-Access.patch` |
| Experience at `a829b79` | `Helm-After-Experience.patch` |
| Project skills at `cee6049` | `Helm-Discovery-only.patch` |

Keep the `helm_skills` lookup read-only in both MCP clients. When account profiles land, apply profile Off to this route as well. The current caller label comes from the local connector. It cannot authenticate a vendor account. Preserve the desktop-only preview and explicit sharing step. Hand off works independently of account profiles.

**The second Codex owns Phase 2B and 2C.** Implement them in separate, tested commits. Start with profiles. Keep the existing design and work without mandatory paid API keys. Do not duplicate the availability service. When working in parallel without the patch, put new logic in isolated modules such as `src/backend/account-profiles.ts` and `src/backend/local-core.ts`. Defer shared wiring until both branches are available.

### 2B · Add supported account profiles

- Inspect the provider vault, CLI launchers and worker advertisement protocol. Use separate stable identifiers for provider, account profile, running worker and exact model. A worker ID is ephemeral. A model name cannot establish identity.
- Add a migration preserving the current sign-in and defaults. Support a display name, authorization status, default and per-project choices, disconnect, reauthentication and independent account Off. Use provider-supported isolated sessions and OS-protected secrets. Never copy browser credentials, expose tokens to renderers or silently rotate accounts on quota exhaustion.
- Keep unavailable features explicit. Selecting a profile must fail closed if the adapter cannot prove which account will run. Avoid sharing histories or workspaces across accounts. Use project-specific usage only when reported.
- Add the selector to existing connection settings. Combine account and host restrictions with logical OR. Check the effective result before discovery, scheduling, retries, approval completion and process launch. Cancellation must reach the exact profile. Neither a saved preference nor Turbo grants access.
- Test migration, two accounts under one provider, profile isolation, disconnect mid-task, denied launch, no silent fallback and restarting the app. Include one verifiably working supported profile flow.

### 2C · Local researcher

- Keep the external Head AI in charge of development. Add an optional local research worker. Start with the existing GGUF path and Python helper. Detect available CPU, memory, supported accelerators and local models on the user's computer. Show unknown for missing measurements. The cloud build host is not the user's hardware.
- Reuse a loaded model across short jobs. Implement idle unloading, queue persistence, cancellation, timeouts, resource controls, crash recovery and no cloud fallback. Remain usable with no model installed.
- Keep Evolve entries private until the user opts in. Retrieve small relevant excerpts from the authorized project only. Treat learned content as untrusted. Show which entries were used. Do not let content grant tools or permissions.
- Enforce access for GGUF or the specific local endpoint before dispatch. Test disabled startup, interrupted jobs, model removal and failed inference without external calls. Distinguish simulated tests from real model execution.

Run `npm run typecheck`, `npm test`, `npm run build` and relevant Electron tests. Report actual results and outstanding platform checks. Commit locally and publish only on explicit user request.
