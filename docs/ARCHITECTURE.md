# Implementation map

Read the source before relying on the older [planning document](../ARCHITECTURE.md). The desktop shell uses Electron, React and TypeScript. Main and preload expose typed IPC from `src/shared/ipc.ts`. SQLite, orchestration and the loopback bridge live under `src/backend`.

## Phase 2A contract

- `svc.availability(projectId)` returns provider and advertised host switches. `svc.setAvailability(projectId, 'global' | 'project', target, off)` is the desktop mutation path. Do not expose mutation through model tools.
- `db.availability.blocked(projectId, target)` checks both scopes. `db.availability.require(projectId, target)` throws on denial. Use the latter immediately before new execution paths. Read state from SQLite each time. Global and local settings survive independently.
- ProviderRegistry guards direct runs and propagates cancellation through abort signals. LocalRelay enforces both the relay switch and the selected host. With restrictions active, channel-only jobs use identified eligible workers or stay in memory for manual reply. Native queue updates cancel outstanding assignments and reject late results.
- Known Claude API and agent aliases share a switch. Codex and the OpenAI API are separate. A custom worker is trusted to advertise its real host. Helm cannot identify arbitrary programs behind unrelated aliases or stop external work outside its control.
- `db.evolve` stores the project library separately from agent memory. Evolve backups cover only its entries. Do not silently add credentials, account configuration or permissions to portable exports.

Run `tests/availability.test.ts` alongside the relay, native queue and Evolve suites after any dispatch change.
