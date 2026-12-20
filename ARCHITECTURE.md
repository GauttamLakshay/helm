# Helm — Architecture & Phased Implementation Plan

> Verified local environment (2026-12-19): Windows, Node.js `v24.14.1`, npm `11.11.0`, Python `3.13.0`, Git `2.55.0.windows.5`, Claude Code CLI `2.1.117` (`%USERPROFILE%\.local\bin\claude.exe`).

## 1. Design Principles

1. **Orchestration, not chat**: Agents operate as typed workers inside a dependency-aware task DAG with explicit states (`pending`, `running`, `awaiting_approval`, `completed`, `failed`, `cancelled`), structured handoff payloads, write coordination, and acceptance criteria.
2. **Local-first & Windows-native**: Desktop shell powered by Electron (`45.x`), persistent state in SQLite (`node:sqlite` `DatabaseSync` — zero native C++ compilation barriers on Windows), credentials encrypted via OS-backed Electron `safeStorage` (Windows DPAPI).
3. **Strict separation of capability classes**: Every provider is explicitly labeled as one of:
   - `coding-agent` — Full autonomous coding agent harness with filesystem/shell/tool loop and session resume (`@openai/codex-sdk`, `@anthropic-ai/claude-agent-sdk`, `google-antigravity` Python SDK).
   - `model-api` — Stateless text/tool generation API where Helm drives prompt execution and optional read-only/approved workspace tools (`@anthropic-ai/sdk`, `openai` Responses API, `@google/genai`).
   - `local-endpoint` — OpenAI-compatible local inference server (`Ollama`, `LM Studio`, `vLLM`, `llama.cpp`) over user-configured loopback/LAN base URL.
   - `mock` — Deterministic local adapter for development, automated testing, and end-to-end verification (clearly labeled as simulated; can run real workspace inspection/diff previews when pointed at a repo).
4. **Honesty over fabrication**:
   - No invented endpoints, cookies, or undocumented auth flows.
   - If a provider does not return token counts or cost, the UI renders **Unavailable** — never synthetic numbers.
   - Reported costs (returned directly by the SDK/API) and estimated costs (derived from published reference rates in `src/shared/pricing.ts`) are stored and displayed separately.
   - Token efficiency is measured against an explicit baseline estimate (naive full-history + full-file broadcast), never advertised as guaranteed savings.
5. **Security by default**:
   - Renderer has `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, and a narrow typed `contextBridge` API.
   - Credentials live only in the Electron main process / OS `safeStorage` vault; they are injected into backend adapters at execution time and scrubbed from logs, prompts, errors, IPC payloads, and inter-agent handoffs.
   - Every workspace path resolves through a boundary check rejecting traversal (`..`) and symlink escapes outside the authorized project root.
   - Repository files and agent outputs are wrapped as untrusted data blocks in handoff prompts.
   - Destructive commands, sensitive file access (`.env`, private keys, credentials), external network/git push actions, and write-lock conflicts require explicit human approval before proceeding.

## 2. Verified Official Provider SDK Matrix

| Provider ID | Class | Official Package / Interface | Auth Method | Verified Version | Usage / Cost Reporting |
| --- | --- | --- | --- | --- | --- |
| `codex` | `coding-agent` | `@openai/codex-sdk` (`Codex`, `startThread`, `resumeThread`, `runStreamed`) | `OPENAI_API_KEY` / `CODEX_API_KEY` or local Codex CLI login | `0.179.0` | Token usage from `turn.completed.usage`; cost unavailable unless computed as estimate |
| `claude-agent` | `coding-agent` | `@anthropic-ai/claude-agent-sdk` (`query`, `resume`, `cwd`, `canUseTool`, `abortController`) | `ANTHROPIC_API_KEY` or local Claude Code login | `0.3.353` | Token usage & `total_cost_usd` where emitted on `result` message |
| `claude-api` | `model-api` | `@anthropic-ai/sdk` (`messages.stream`, `cache_control: { type: 'ephemeral' }`) | `ANTHROPIC_API_KEY` | `1.23.0` | Exact input, output, cache creation, and cache read tokens; estimated cost |
| `openai-api` | `model-api` | `openai` (`responses.create` with `stream: true`, `reasoning.effort`) | `OPENAI_API_KEY` | `7.79.0` | Exact input, cached input, output, reasoning tokens; estimated cost |
| `gemini-api` | `model-api` | `@google/genai` (`models.generateContentStream`, `models.list`, `abortSignal`) | `GEMINI_API_KEY` | `3.12.0` | Exact `promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`; estimated cost |
| `antigravity` | `coding-agent` | Python sidecar wrapping PyPI `google-antigravity` (`Agent`, `LocalAgentConfig`, `chat`, `cancel`) | `GEMINI_API_KEY` or Vertex AI credentials | `0.1.24` (PyPI) | Reported only if emitted by SDK; otherwise marked `Unavailable` |
| `local-openai` | `local-endpoint` | OpenAI-compatible HTTP (`/v1/models`, `/v1/chat/completions` streaming with `stream_options.include_usage`) | Optional API key + user-defined base URL | Built-in | Exact tokens if server emits `usage`; cost `Unavailable` (local compute) |
| `mock` | `mock` | Local deterministic simulator (`src/backend/providers/mock.ts`) | None | Built-in | Tagged `simulated` / clearly distinct from live provider telemetry |

> **Important note on Google Antigravity SDK**: Google publishes the official runtime harness as a Python package (`google-antigravity`), not a core Node.js SDK. Therefore Helm connects to it through a dedicated Python stdio JSON-Lines sidecar (`python-sidecar/antigravity_bridge.py`). If Python or `google-antigravity` is not installed, the adapter honestly reports `unavailable` with exact installation instructions rather than faking connectivity.

## 3. System Topology

```mermaid
flowchart LR
    subgraph Renderer["React + TypeScript + Vite (Sandboxed Renderer)"]
        UI["Workspace UI\n(Workflow, Timeline, Diffs, Usage, Memory, Providers)"]
    end

    subgraph Preload["Typed Preload Bridge"]
        IPC["window.helm\n(contextBridge)"]
    end

    subgraph Main["Electron Main Process"]
        Vault["OS SecretVault\n(safeStorage / DPAPI)"]
        Host["BackendHost\n(IPC Router + Lifecycle)"]
    end

    subgraph Backend["Headless Orchestration Backend (src/backend/)"]
        Orch["OrchestrationEngine\n(Sequential / Parallel / Review / Consensus / Smart)"]
        Sched["TaskScheduler\n(DAG + Budgets + Retries)"]
        Eff["TokenEfficiencyEngine\n(Diffs, Memory, Cache, Routing, Baseline)"]
        WS["WorkspaceManager\n(File Locks, Git Snapshots, Worktrees, Diffs)"]
        Sec["SecurityGuard\n(Workspace Jail, Redactor, Approval Gate)"]
        DB["SQLite Store\n(node:sqlite DatabaseSync)"]
        Reg["ProviderRegistry"]
    end

    subgraph Adapters["Official Provider Adapters"]
        Mock["Mock Adapter"]
        Codex["@openai/codex-sdk"]
        ClaudeA["@anthropic-ai/claude-agent-sdk"]
        ClaudeAPI["@anthropic-ai/sdk"]
        OAI["openai (Responses API)"]
        Gem["@google/genai"]
        Local["OpenAI-Compatible Local"]
        AGY["Antigravity Python Sidecar"]
    end

    UI <--> IPC <--> Host
    Host <--> Vault
    Host <--> Orch
    Orch <--> Sched
    Orch <--> Eff
    Orch <--> WS
    Orch <--> Sec
    Orch <--> DB
    Orch <--> Reg
    Reg --> Mock & Codex & ClaudeA & ClaudeAPI & OAI & Gem & Local & AGY
```

## 4. Module Boundaries

- `src/shared/` — Zero Node/DOM imports. Canonical types, role templates (8 default roles), provider metadata catalog, reference pricing table, and typed IPC contract.
- `src/backend/db.ts` — SQLite schema & migrations (`projects`, `agents`, `workflow_runs`, `tasks`, `handoffs`, `events`, `memory_entries`, `usage_records`, `approval_requests`, `audit_logs`, `task_cache`, `file_locks`, `snapshots`).
- `src/backend/security.ts` — Canonical path containment (including `realpath` symlink check), secret pattern redactor (API keys, bearer tokens, registered secrets), sensitive path classifier, destructive command detector, untrusted-context XML/fence wrapper.
- `src/backend/workspace.ts` — Scoped directory scanner, SHA-256 snapshot hashing, unified diff generator, real Git integration (`status`, `diff`, `log`, `branch`, isolated `worktree` add/remove, merge-conflict check, rollback via git/backup snapshot), file-level advisory write lock registry.
- `src/backend/efficiency.ts` —
  - Relevant file ranking (keyword + symbol + import-adjacency scoring capped by token budget).
  - Incremental diff extraction instead of resending full files.
  - Persistent compressed project memory (structured decisions, architecture notes, resolved bugs).
  - Structured handoff payload (`taskId`, `objective`, `relevantFiles`, `decisions`, `results`, `unresolvedIssues`, `nextAction`).
  - Prompt caching breakpoint planner (Anthropic `cache_control`, OpenAI/Gemini cache telemetry tracking).
  - Duplicate task fingerprinting & reusable task result cache (invalidated when referenced file hashes change).
  - Capability-based model routing & operation modes (`economy`, `balanced`, `maximum_quality`).
  - Preflight token estimator and naive-baseline comparison metrics.
- `src/backend/scheduler.ts` — Kahn/topological DAG validator (cycle detection), readiness resolver, budget-aware concurrency limiter, retry/backoff, timeout tracking.
- `src/backend/orchestrator.ts` — Executes `sequential`, `parallel`, `review`, `consensus`, and `smart_delegation` workflows. Enforces `maxIterations`, `maxCommRounds`, `timeoutMs`, `retryLimit`, and acceptance-criteria early termination. Handles pause (drains safe checkpoints), resume (rehydrates persisted SQLite state without losing history), cancel (aborts active `AbortController`s and child processes), and human approval round-trips.
- `src/backend/event-bus.ts` — Structured real-time event emitter with persisted event log replay.
- `src/backend/server.ts` — Optional authenticated loopback WebSocket/HTTP server (`127.0.0.1`, ephemeral port + CSPRNG bearer token) enabling headless runs and automated verification.
- `src/main/secret-store.ts` — Uses Electron `safeStorage` (async preferred where available, DPAPI on Windows). Persists encrypted ciphertext blobs inside SQLite `encrypted_secrets` table. Refuses to store plaintext silently if OS encryption is unavailable.
- `python-sidecar/antigravity_bridge.py` — Minimal NDJSON stdio bridge wrapping the official `google-antigravity` Python SDK with `probe`, `run`, and `cancel` commands.

## 5. SQLite Data Model

Key tables (all indexed by `project_id` / `run_id` / `created_at`, WAL enabled, foreign keys ON):
- `projects`: id, name, workspace_path, operation_mode, default_workflow_mode, budget_tokens, budget_usd, created_at, updated_at
- `agents`: id, project_id, name, provider_id, model, role, instructions, reasoning_level, token_budget, permissions_json, tools_json, enabled, sort_order
- `workflow_runs`: id, project_id, objective, mode, operation_mode, status, acceptance_criteria_json, max_iterations, max_comm_rounds, timeout_ms, iteration_count, baseline_estimated_tokens, started_at, completed_at, summary, git_snapshot_ref
- `tasks`: id, run_id, project_id, title, description, agent_id, depends_on_json, status, priority, attempts, max_retries, target_files_json, output_summary, handoff_json, fingerprint, reused_from_task_id, test_results_json, created_at, started_at, completed_at, error
- `handoffs`: id, run_id, task_id, from_agent_id, to_agent_id, payload_json, context_tokens_est, baseline_tokens_est, created_at
- `events`: id, project_id, run_id, task_id, agent_id, type, message, data_json, created_at
- `memory_entries`: id, project_id, category, title, content, source_task_id, pinned, token_est, updated_at
- `usage_records`: id, project_id, run_id, task_id, agent_id, provider_id, model, input_tokens, output_tokens, cached_input_tokens, cache_write_tokens, reasoning_tokens, context_tokens_est, reported_cost_usd, estimated_cost_usd, cost_source, usage_available, simulated, created_at
- `approval_requests`: id, project_id, run_id, task_id, agent_id, category, title, detail, command_or_path, risk_level, status, created_at, resolved_at
- `audit_logs`: id, project_id, actor, action, target, decision, detail, created_at
- `task_cache`: fingerprint, project_id, task_id, file_hashes_json, result_json, created_at
- `file_locks`: file_path, project_id, run_id, task_id, agent_id, acquired_at
- `snapshots`: id, project_id, run_id, label, git_ref, manifest_json, created_at
- `encrypted_secrets`: provider_id, cipher_b64, hint, updated_at

## 6. Phased Implementation Plan

### Phase 1 — Core Foundation & Mock End-to-End Flow (Immediate)
- Electron + React + TypeScript + Vite scaffold with strict security hardening.
- SQLite persistence (`node:sqlite` `DatabaseSync`), security guardrails, workspace inspector & Git diff reader.
- Token Efficiency Engine v1 (structured handoffs, relevant context selection, baseline tracking, operation modes).
- Dependency-aware DAG scheduler & Orchestration Engine (`sequential`, `parallel`, `review`, `consensus`, `smart_delegation`).
- Full dark-themed developer workspace UI (Sidebar, Agent Config, Workflow Graph, Timeline/Streaming, Changes/Diffs/Tests, Approval Modal, Usage Dashboard, Memory Panel, Providers Settings).
- Rich Mock provider demonstrating two+ agents completing a structured workflow with streaming output, structured handoff, real file diff inspection, approval prompt, pause/resume/cancel, and restart persistence.

### Phase 2 — Real Codex & Claude Integrations
- Official `@openai/codex-sdk` adapter with auth check, session create/resume, `runStreamed()`, abort/process cleanup, and real usage reporting.
- Official `@anthropic-ai/claude-agent-sdk` adapter with `cwd`, `resume`, `canUseTool` bridged to Helm human approvals, `abortController`, streaming, and usage/cost reporting.
- Official `@anthropic-ai/sdk` adapter with `messages.stream()`, `cache_control` prompt caching, and exact cache token telemetry.

### Phase 3 — Antigravity, Gemini, OpenAI & Local Model Adapters
- Official `openai` SDK adapter (Responses API streaming, `reasoning.effort`, `cached_tokens`, `models.list`).
- Official `@google/genai` adapter (`generateContentStream`, `cachedContentTokenCount`, `models.list`, `abortSignal`).
- OpenAI-compatible local endpoint adapter (Ollama / LM Studio / vLLM / llama.cpp discovery & streaming).
- Python sidecar (`python-sidecar/antigravity_bridge.py`) wrapping official `google-antigravity` PyPI package with honest probe/run/cancel.

### Phase 4 — Collaboration, Efficiency & Safety Hardening
- Persistent compressed project memory curation & automatic extraction from completed tasks.
- Duplicate task fingerprinting & reusable result cache with file-hash invalidation.
- File-level write locks, Git snapshots, isolated agent worktrees, merge-conflict detection, and rollback.
- Real test command execution (with approval gate) and parsed pass/fail reporting.
- Comprehensive credential redaction, OS `safeStorage` vault, credential revocation, and audit log viewer.

### Phase 5 — Verification, Polish & Windows Packaging
- Automated unit and integration test suite covering DB, security, efficiency, scheduler, workspace/Git, orchestrator, and provider registry.
- TypeScript type-check (`tsc`), Vite/Electron production build, headless Electron launch & real rendered UI screenshot inspection.
- `electron-builder` Windows packaging configuration (`NSIS` installer + portable build).
- Complete `README.md` with Windows setup, provider connection guides, architecture summary, and troubleshooting.
