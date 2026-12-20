# Helm — Universal AI Orchestration Platform

**Helm** is a local-first Windows desktop application for connecting, coordinating, and managing multiple AI models and autonomous coding agents through one unified workspace.

Rather than a multi-model chatbot, Helm executes structured multi-agent workflows over a dependency-aware task DAG — with **structured inter-agent handoffs**, **token efficiency controls**, **Git diff review**, **OS-backed credential encryption**, **file-level write coordination**, and **human approval gates**.

---

## Screenshots

| Head AI Workspace | Supervisor AI & A/B/C Validation |
| --- | --- |
| ![Head AI Workspace](docs/screenshots/01-head-ai.png) | ![Supervisor AI Dashboard](docs/screenshots/02-supervisor.png) |

| DAG Workflow & Context Compiler | Frosted Glass Workshop Drawer |
| --- | --- |
| ![DAG Workflow](docs/screenshots/03-workflow.png) | ![Workshop Drawer](docs/screenshots/04-workshop-drawer.png) |

| Benchmark Laboratory | Providers & OS-Backed Vault |
| --- | --- |
| ![Benchmark Laboratory](docs/screenshots/05-benchmarks.png) | ![Providers & Vault](docs/screenshots/06-providers.png) |

> Screenshots captured from a clean disposable demo workspace using the deterministic **Mock** adapter (clearly labeled `Simulated` in the UI).

---

## Key Capabilities

- **Official Provider Adapters** (clearly separating *Coding Agents*, *Model APIs*, *Local Endpoints*, and *Mock*):
  - **OpenAI Codex SDK** (`@openai/codex-sdk`) — coding agent with sandbox modes, streaming events, thread resume, and usage telemetry
  - **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`) — coding agent runtime with `canUseTool` bridged to Helm approvals, session resume, and reported cost/usage
  - **Google Antigravity SDK** (`google-antigravity` via Python stdio NDJSON sidecar) — honestly reports `unavailable` until Python package is installed
  - **Claude API** (`@anthropic-ai/sdk`) — streaming Messages API with ephemeral `cache_control` prompt caching
  - **OpenAI API** (`openai`) — streaming Responses API with configurable `reasoning.effort` and cached input telemetry
  - **Gemini API** (`@google/genai`) — streaming `generateContentStream`, live model discovery, `cachedContentTokenCount`, and abort signals
  - **Local OpenAI-Compatible Endpoints** — Ollama, LM Studio, vLLM, or llama.cpp (`/v1/models` and `/v1/chat/completions`)
  - **Mock Simulator** — deterministic local adapter for development, demos, and automated testing (always tagged `simulated`)
- **Orchestration Engine**:
  - 5 workflow modes: **Sequential**, **Parallel**, **Review**, **Consensus**, and **Smart Delegation**
  - Dependency-aware DAG scheduler with cycle detection, retries, timeouts, `maxIterations`, and `maxCommRounds` guards
  - Pause, resume (preserving persisted SQLite task history across restarts), and cancel with `AbortController` teardown
- **Token Efficiency Engine**:
  - Relevant file selection (excludes sensitive files like `.env` and private keys)
  - Incremental Git diff handoffs instead of repeated full-file transfers
  - Persistent compressed project memory (auto-captures decisions from handoffs)
  - Structured handoff payloads (`taskId`, `objective`, `relevantFiles`, `decisions`, `results`, `unresolvedIssues`, `nextAction`)
  - Prompt caching breakpoint planner (Anthropic `cache_control` + cache telemetry)
  - Duplicate task fingerprinting & reusable task result cache (invalidated when target file hashes change)
  - Capability-based routing & 3 operation modes: **Economy**, **Balanced**, **Maximum Quality**
  - Preflight token/cost estimator and analytical baseline comparison *(no guaranteed savings claimed)*
- **Shared Workspace & Git Collaboration**:
  - Scoped file scanning, SHA-256 manifest snapshots, and one-click rollback
  - File-level advisory write locks with conflict approval gating
  - Optional isolated Git worktrees for parallel conflicting tracks
  - Live Git status, merge-conflict warnings, syntax-colored unified diff viewer, and project test runner
- **Honest Telemetry**:
  - **Reported cost** (returned directly by the SDK) and **Estimated cost** (calculated from published reference rates) are strictly separated
  - Missing usage or cost telemetry is shown as **Unavailable** — never fabricated
  - Simulated mock records are clearly labeled `[simulated]`
- **Security**:
  - Electron renderer hardened (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP)
  - API keys encrypted using Electron `safeStorage` (**Windows DPAPI**); refuses silent plaintext persistence on disk
  - Workspace containment checks (blocks `..` traversal and symlink escapes)
  - Secret pattern redaction across logs, errors, events, and peer handoffs
  - Untrusted repository data and peer outputs wrapped inside `<untrusted_data>` fences
  - Human approval banner for destructive commands, external transfers, sensitive files, and write conflicts
  - Full audit log and one-click credential revocation

---

## Windows Setup

### Prerequisites
- **Windows 10/11 (x64)**
- **Node.js 22+ / 24+** (`node -v`) — required for built-in `node:sqlite`
- **Git** (`git --version`)
- **Python 3.10+** *(optional — only needed for the Google Antigravity Python SDK sidecar)*

### Install & Run

```powershell
# 1. Install dependencies
npm install

# 2. Launch in development mode (Vite HMR + Electron desktop shell)
npm run dev

# Or build & launch production bundles
npm run build
npm start
```

### Verification Commands

```powershell
npm run typecheck   # Strict TypeScript checks (node + web tsconfigs)
npm test            # Automated Vitest unit & integration test suite
npm run build       # Vite renderer + esbuild Electron main/preload/server
```

### Windows Packaging

```powershell
npm run pack:win    # Unpacked directory build in release/
npm run dist:win    # NSIS installer + portable executable in release/
```

---

## Connecting Providers

Open **Providers** in the sidebar or tab strip to configure credentials, inspect capability flags, and run live **Test Connection** checks:

| Provider | How to Connect |
| --- | --- |
| **OpenAI Codex SDK** | Sign in via official Codex CLI (`codex login`) **or** save `OPENAI_API_KEY` / `CODEX_API_KEY` in the vault. |
| **Claude Agent SDK** | Use an authenticated local Claude Code CLI (`claude`) **or** save `ANTHROPIC_API_KEY` in the vault. |
| **Google Antigravity SDK** | Install the official Python package: `pip install -r python-sidecar/requirements.txt` and configure `GEMINI_API_KEY` (or Vertex credentials). |
| **Claude API** | Save `ANTHROPIC_API_KEY` in the vault. Supports live model discovery and ephemeral prompt caching. |
| **OpenAI API** | Save `OPENAI_API_KEY` in the vault. Uses the Responses API with reasoning effort and cached token reporting. |
| **Gemini API** | Save `GEMINI_API_KEY` in the vault. Uses `@google/genai` streaming with live model discovery. |
| **Local OpenAI-Compatible** | Start Ollama (`http://127.0.0.1:11434/v1`), LM Studio (`http://127.0.0.1:1234/v1`), vLLM, or llama.cpp and click **Test Connection**. |
| **Mock Simulator** | Ready out of the box with zero API keys required. |

> **Security note**: API keys entered in the UI are encrypted via Windows DPAPI (`safeStorage`) before storage in SQLite (`%APPDATA%\helm\helm.db`) and never appear in renderer state, logs, prompts, or inter-agent handoffs.

---

## Architecture Overview

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the verified SDK matrix, topology diagram, SQLite schema, module boundaries, and phased implementation plan.

```text
src/
  shared/     # Types, 8 role templates, provider catalog, reference pricing, typed IPC
  backend/    # Headless Node.js orchestration, SQLite DB, security, Git workspace, efficiency engine, adapters
  main/       # Electron main process, sandboxed preload bridge, DPAPI secret vault
  renderer/   # React + TypeScript + Vite dark-themed desktop workspace UI
python-sidecar/
  antigravity_bridge.py  # NDJSON stdio bridge for official google-antigravity Python SDK
tests/                   # Automated unit & end-to-end integration tests (Vitest)
```

---

## Troubleshooting

- **"Desktop IPC bridge not detected"**: Open Helm via `npm run dev` or `npm start` rather than opening the Vite URL directly in a browser.
- **`google-antigravity` shows `unavailable`**: Install it in the Python interpreter pointed to by `python` (or set `HELM_PYTHON` to your venv executable) using `pip install -r python-sidecar/requirements.txt`.
- **Local endpoint connection refused**: Confirm your local server (Ollama, LM Studio, vLLM) is listening and includes `/v1` in the Base URL (e.g., `http://127.0.0.1:11434/v1`).
- **Electron SQLite warning**: Node.js prints an `ExperimentalWarning: SQLite` notice once on stderr; SQLite persistence via `node:sqlite` (`DatabaseSync`) runs cleanly with WAL mode and requires no C++ compiler toolchain on Windows.
- **Rebuilding after native or SDK updates**: Run `npm run build` before `npm start` or `npm run dist:win`.
