# Helm

Helm is a desktop app for working with AI assistants on local projects.

1. Choose **Open a project** and select a trusted folder. Keep **Use my own AI** to work without provider API keys.
2. Open **Build** to create a browser app with an optional local database. Try one of the examples below.
3. In **Chat**, describe your idea or pick a suggestion. You can edit it before pressing **Send**. Choose **Connect AI** for automatic replies, or use **Add reply** when a prompt is ready to copy into another chat.
4. Open **Canvas** for notes and linked agents, or **Tools** to find code, check usage or shorten a log.

Click the project name to switch projects. **Team** opens Agents Corner and assistant settings. **Options** in Chat contains collaboration and verification settings. Open **More** for workflows, changes, activity, project usage, Evolve, memory, supervision and benchmarks.

---

## Evolve · local knowledge and recovery

Open **More → Evolve** in a project. Choose **New entry** to save a note, source, skill or experiment. You can start from a copy of a project memory. Search by words or type, then open an entry to change or delete it. Helm stores text locally in project-specific SQLite tables in `helm.db`. No AI runs, no URLs are fetched and entries are never automatically included in prompts. Keep secrets out of entries. Removing a project also removes its library and schedule.

**Review work** shows recent builds and finished workflows. You can also open a specific build from **Build → Checks → Review in Evolve**. Compare recorded checks with what you tried yourself. Write what worked or what you would change, choose whether to include the evidence, then review and save the note.

- Open **Build options → Past lessons** to see up to three recent reviews for this project and app type. Keep the generated Source field intact for matching. Your prompt stays unchanged.
- In **Build → Design → My style**, save one look for this device. Try it in another project and save a version if you like it. You can replace or forget the look. It excludes the app name and content and stays outside project backups.

**Hand off** prepares a short prompt to paste into another AI session. Describe the next task, select up to five library entries and optionally include the current Git branch and commit. Review every line before you copy. Helm shortens long entries and filters some common secrets, but the filter can miss sensitive text. Give the next session access to the correct checkout separately. Helm sends nothing automatically.

**Backups** covers this project's Evolve entries and project name only. Back up your workspace, app records and other Helm data separately.

1. **Back up now** creates a new compressed, encrypted `.helmevolve` file in a folder you choose. Use an external disk or a synced folder such as Google Drive for desktop. Keep the live database outside sync. Store your passphrase separately. Helm cannot recover a forgotten passphrase.
2. **Daily backup** saves immediately and checks for changes at startup and every 15 minutes while Helm runs. It writes another file after at least 24 hours if entries changed. This requires OS secure storage for a protected copy of the passphrase. Turn it off to remove the saved secret. Keep the external drive mounted or reconnect it for a retry. Review old files periodically. Helm does not automatically prune them.
3. **Verify file** checks the passphrase, authentication tag and backup format without importing. Test recovery periodically on a separate device or empty project.
4. **Restore** previews the source project and entry count before a merge. Exact duplicates are skipped. Differing versions remain separate, including entries deleted since the backup.

Phase 1 supports text and references. The per-project limit of roughly 64 MiB measures serialized entry data with space reserved for backup metadata. SQLite indexes and temporary files use additional disk space. The local database relies on your OS account and disk protection. Backup files use scrypt and AES-256-GCM, with a fresh salt and nonce each time. Helm reads back and authenticates each staged file before publishing it. Cloud providers handle their own sync status.

## Discover public skills and resources

1. Open **More → Evolve → Discover**. Enter interests such as “3D lighting, shadows” or leave the field blank. Helm also considers recent build titles, unfinished manual checks and notes from project reviews. Matching happens locally.
2. Expand **Sources** to choose public indexes. You can add one public GitHub skill repository per project by pasting its URL or entering `owner/repo`. Choose **Discover now** for one check. Select **Check daily while Helm is open** before starting to keep checking automatically.
3. Browse **For you**, **Skills**, **Resources** and **Updates**. Expand the source report to check counts and failures. Dismiss unwanted suggestions or restore them under **Dismissed**. The New label marks items absent from the previous successful check of that source.
4. Select **Review** to read a skill or source. Edit the draft and save it to Evolve if useful. Check the original source, license, dependencies and instructions. Markdown stays plain text. Helm does not execute it or download bundled scripts. Saving a resource keeps a link and notes. Discovery never automatically shares a skill with assistants.
5. Use **Settings** to change interests or sources, or uncheck daily checks and select **Save settings**. **Stop** cancels the current scan. Results from unavailable sources remain available from the last successful check.

Built-in sources cover Anthropic, OpenAI, Vercel, Three.js and Remotion skill catalogs, community design, game and audio directories, the web.dev blog and the latest Godot release. Discovery uses public GitHub endpoints and web.dev without keys or inference. Hosts can see normal request metadata including the repository names and any skill paths you preview. Project content and search terms stay local. Public limits, removed files and changes to directory formats can affect availability. Listing a resource does not guarantee its quality, price, availability or usage rights.

**Storage and schedule.** Discovery checks due projects at startup and every 15 minutes while the desktop app runs, with at least 24 hours between completed automatic checks per project. The local inbox keeps up to 24 active candidates and 24 dismissed items per source. The most recent 1,500 decisions are remembered per project. Saved entries use the usual Evolve backup system. Inbox state and schedules remain on the device.

## Project skills

Open **More → Evolve → Skills**. Try the CSV export starter, edit it and save it. Type “Build an expense tracker with CSV export” in **Build**. Open the matching skills below the prompt to see what matched and how often each skill helped.

- **Bring your own.** Import a local UTF-8 Markdown file such as a GitHub repository’s `SKILL.md` (up to 64,000 characters). Review the full text, keep the source and license details, then save it. Helm never runs or downloads companion scripts. To turn a lesson into a separate skill, open its saved note and choose **Copy as skill**.
- **Use a suggestion.** Build and Hand off show up to three local matches. Selecting an assistant in Build enables **Add to prompt**. Review the editable prompt before sending. Offline templates ignore external instructions. Hand off includes only items you select, with a separate preview before copying.
- **Rate the result.** In **Review work → Rate skills used**, choose Helped or Missed. You can change or undo your rating. Helm counts one outcome per skill per saved version or finished workflow. Ratings break ties between equally relevant matches. Changing skill content resets the ratings. Evolve backups include saved skills. Ratings and sharing permissions stay on this device.
- **Let a connected assistant look up a skill.** Choose **Share with AI**, check the title and excerpt for sensitive information and confirm **Share for 1 hour**. Any connected assistant with project access can request matches while Helm is open. The desktop lookup makes no model call. An assistant processing returned text may use quota. **Stop sharing** or **Stop sharing all** blocks future reads. Previously received text can remain with the recipient.

Both MCP connectors expose `helm_skills`. With the CSV skill shared, try asking the connected assistant to call `helm_skills` with `{"query":"CSV export"}`. The Local Relay terminal command also accepts `skills "CSV export"`. A lookup returns up to three titles and 420-character excerpts. Empty results leave the assistant free to use other sources. The lookup cannot edit entries, record ratings or enable sharing.

### Skill Forge · drafts, checks and version history

Turn a good result into a versioned, reusable technique without spending model tokens. Open **More → Evolve → Review work** and choose **Turn into skill**, open any saved note, experiment or source and choose **Turn into skill**, pick **Draft in Forge** from a **Discover** review, or open **More → Evolve → Skills → New draft**.

- **Private drafts first.** Drafts stay in your local database and never appear in Skills matching, Build or Hand off suggestions, or `helm_skills` until you explicitly review and approve them. Unknown facts and licenses stay blank.
- **Static checks and sample validation.** Open **Checks & cases** to review lint findings (missing triggers, duplicate content, invalid links, unsafe instructions, embedded shell warnings, blank licenses, local paths and likely secrets) and test user-pasted sample outputs against deterministic `contains`, `contains all`, `not contains` or manual checks. Helm never executes Markdown shell commands.
- **Optional assistant refinement.** Expand **Ask an assistant to tighten this draft** inside the editor to generate a redacted clipboard prompt you can review and paste into your preferred assistant. Nothing is sent automatically.
- **Versions, diffs and rollback.** Choose **Revise** on an approved skill to work on a pending draft while the previous version stays active. Open **History** to compare any two revisions, inspect ratings recorded **for that specific version**, or roll back by recording a new version. Approving a revision or rolling back clears active ratings and stops temporary AI sharing.
- **Backups.** Existing version-1 `.helmevolve` backups still verify and restore cleanly. When a project has Skill Forge revisions, Helm saves a version-2 `.helmevolve` backup including revision history and provenance while keeping ratings, private drafts and active sharing grants out of backups.

## Build an app from one prompt

Choose **Build**, describe the app and click **Build app**. In Ask mode, confirm the new folder. You can use an empty project and leave AI disconnected for these examples.

| Example prompt | What runs locally |
| --- | --- |
| Build a dark expense tracker called Pocket Ledger in INR. | Category charts, totals, search, editing and CSV export |
| Make a task manager called Daylist with priorities and due dates. | Completion, priorities, filters and progress |
| Build an inventory app called Stockroom with fields Item, Quantity, Price, Supplier. | A custom form, search, sorting, numeric totals and CSV export |

**Offline templates** make zero model calls. You can set the name with “called”, request a dark theme, and specify currency on expense trackers. To define your own record type, end the prompt with “fields” and 2–10 comma-separated field names. The first field is required text. These templates support the listed features only.

**Custom apps** require a project created with **Use my own AI**. Open **Connect AI** and configure a trusted launcher or connect an automatic relay worker. Choose its exact host and model in Build. A “found” label means the CLI is on PATH. Check its sign-in and model access separately. Local GGUF requires Python, llama-cpp-python and your own GGUF chat model. Helm uses no provider API key for Build. Cloud assistants can still use their own account quota or billing. Only connect tools you trust.

### Choose how much AI to use

**Build options** lets you set a daily limit for the project's Build requests. The counter resets at midnight UTC. Zero allows offline builds, local visual edits and verified cache hits. Each generation attempt, including a failed or declined launch, counts against this limit. It does not measure your provider's remaining allowance. An optional repair can make one extra request with a short failure report and up to 8,500 characters of the broken draft.

Helm recommends idle assistants using their setup preferences, specialty and routing history. It skips reserved workers for recommendations. For unsupported templates it can select an available, configured GGUF launcher locally. Choose a connected cloud assistant explicitly. The selected worker and exact model stay pinned. The first request contains only a short instruction and your prompt. **Revise with AI** includes the selected version's HTML, up to 14,000 characters. No repository scan or chat transcript is sent. Matching requests reuse a verified recent version and rerun the checks.

### Review and refine

- **Design** changes the name, accent color, typography, spacing, roundness and the starting theme of a template. Try the desktop and phone viewports. **Save version** creates a new checked copy. Custom HTML may override some styling.
- Drop a PNG, JPEG or WebP on the prompt to estimate an accent color, light or dark mode, and a rough layout locally. Only a short description goes to the model. Offline templates keep their existing layout.
- **Checks** and **Canvas → Build map** share progress and your manual checklist. Helm checks startup, controls and console errors. For templates it creates, reloads and deletes a test entry. For a marked custom button (`data-helm-test`), it checks for a visible text change. Try the remaining features yourself.
- **Versions** lists the last 25 results. Select an older one and choose **Restore as copy** to recover the saved source, even after the working file changes. If a run is interrupted, return to Build to recover the last prompt. Review the request and select the assistant before retrying. Restoring the app does not restore user records.
- **Preview** opens a sandboxed window. Network requests and external navigation are blocked. Preview data is private to its version. Design previews use temporary storage.

### Run and export

Choose **Export → Launch locally** for the built-in Node and SQLite server. It opens a private loopback address in your browser and stops when you stop it or exit Helm. Each version has its own database under Helm's user data folder. The database supports the standard localStorage getItem, setItem, removeItem and clear methods, with a 2 MiB limit. Reload after a conflicting write from another tab.

**Show files** locates the version folder. **Download ZIP** packages its verified HTML, the fixed server runtime, package manifest and instructions. It excludes private records and unverified file edits. Pick a new filename. Extract it and run `node server.cjs` with Node 22.13 or newer, or open `index.html` directly. No package downloads are needed. The exported version starts with separate data. Back up `data.sqlite` before replacing a standalone server folder.

The builder targets browser apps with optional local persistence. It does not provision a public host, create custom backend services or install third-party dependencies. Review generated code before running it outside the sandbox or distributing it.

Run `npm run typecheck`, `npm run build` and `npm test` for the project checks. Run `npm run test:preview` with a desktop display and Electron installed for the isolated browser tests.

## Local Toolbox

Open **Tools** beside Canvas. All three tools run without provider keys or model requests. Install dependencies with `npm ci` including the optional packages for your operating system and CPU. Build Windows installers on Windows x64 so the matching ccusage binary is installed.

### Code map

Search by file or symbol name. Select a file to see declaration ranges. **Copy** puts the file location and signature on your clipboard. Helm shares this index with the context compiler. [Tree-sitter](https://github.com/microsoft/vscode-tree-sitter-wasm) parses Python, Go and Rust with bundled WASM grammars. The TypeScript compiler handles JavaScript and TypeScript. **Text** indicates a fallback.

The open map refreshes every 15 seconds while visible. Turn off **Auto** for manual refresh. A refresh checks file metadata and reuses unchanged content hashes and cached symbols. A changed file is parsed again. The map skips symlinks, sensitive paths and files over 512 KiB. It shows up to 200 source files and 3,000 symbols, with up to 500 declarations per Tree-sitter file. It is a source outline, separate from the workflow graph.

### Device usage

Choose **Codex** or **Claude Code** under **Tools → Check AI usage** or **More → Usage**. Helm runs the bundled [ccusage](https://github.com/ccusage/ccusage) binary with offline pricing and telemetry disabled via `--offline`, and requests token counts only. The seven-day report includes local sessions across projects for the current account. Helm respects `CODEX_HOME` and `CLAUDE_CONFIG_DIR`. Only daily counts return to the UI. Reports stay separate from project budgets to avoid double-counting. Deleted logs, unsupported formats and other devices can leave gaps. These reports cannot determine remaining subscription quota.

### RTK log compressor

Install [RTK OSS for Windows x64](https://github.com/rtk-ai/rtk/releases/download/v1.4.0/rtk-oss-x86_64-pc-windows-msvc.zip) or the matching [OSS release](https://github.com/rtk-ai/rtk/releases) for your OS. Extract the archive, add the directory containing `rtk.exe` or `rtk` to PATH, and restart Helm. No global hooks or proxy setup are needed. The Windows x64 OSS zip for v1.4.0 has SHA-256 `21b784caca5ade58b7db59ef91cd57d6ba453fe16f4416d47351526b0f65ae37`.

Paste up to 128,000 characters in **Tools → Shorten a log** or click **Shorten log** on a Canvas note or a test result in Changes. Test results provide the last 4,000 characters. Helm applies its secret filters and sends text to `rtk log` over stdin in a temporary directory. Pasted commands are never executed. The preview estimates tokens from text length. Check the summary against the original because filtering can omit relevant lines. On Canvas, **New summary note** keeps the original available and creates a separate note you can link to an agent.

## Work side by side on the project canvas

Open **Canvas** beside **Chat**. Each project has its own board. Drag a card by its grip, drag the background to pan, scroll the background to zoom, or choose **Fit cards**. Expand a card to read a long result. Press Escape to return.

1. Add a **Note** with a short brief, or use **Web** to capture a public page.
2. In a Local Relay project, choose **Link agent** to create a connected card. Select a configured host and model or let Auto choose an eligible worker. Use **Preview** to check the first 2,400 characters of the source note or its latest successful result. To use a passage further down, select text in a result and choose **Clip note**, then link that note.
3. Write a prompt and click **Run**. Start other cards while you wait. Each run takes a snapshot of the linked excerpt and prompt. Helm omits workspace context and conversation history. Links never start a run by themselves. You can cancel active requests in **AI requests** or **Add reply**.

Cards run one text request at a time through the project's existing relay settings, budgets and approval rules. A CLI can still use its own permissions and account quota. Notes, arranging cards and web captures make no model calls. Mixed projects support notes and web captures. Helm stores up to 40 cards per project in its local SQLite database, including URLs, prompts and the latest successful result per card (up to 32,000 characters). Keep secrets out of cards. Removing a card removes its links. Project deletion removes the board.

### Optional web capture with Obscura

Install the official [Obscura release](https://github.com/h4ckf0r0day/obscura/releases) separately. On Windows x64 extract the Windows archive, keep the DLLs and executables together, add that directory to PATH and restart Helm. Check that `obscura fetch --help` includes `--obey-robots` and `--dump`. Helm uses the local CLI without a browser account, cloud service or API key.

Choose **Web**, enter a public HTTP(S) address on a standard port, select Text, Markdown or Links and click **Capture**. This contacts the site using a fresh temporary directory and Obscura's default private-network protection. Site rules, proxy requirements and page compatibility can prevent capture. Helm displays the output as inert text. Review it before passing excerpts to an agent.

## Run an installed assistant with its window closed

Open a trusted project with **Use my own AI**. Open **Connect AI** (or **AI connections**) in the top bar, expand **Connect an installed assistant**, choose an enabled channel and select an installed CLI. Enter exact supported model IDs separated by commas. Choose **Connect assistant** and check the executable path and model list before approving it. For a local GGUF model, choose the file instead.

Helm needs to stay running. A separate terminal worker and open AI tabs are optional. When a task arrives, Helm runs the approved executable in the project directory, reads its response and lets the process exit. The first model is the default for direct channel requests. Routed requests can choose another saved ID. An alias does not grant access to a model or a subscription. Set up and sign in to the corresponding CLI before using it. Windows requires native executables for these launchers. An app with only a GUI needs a compatible integration or a manual handoff.

| Project access | Effect on Local Relay |
|---|---|
| Ask every time | The desktop asks before starting a program or publishing a file request. This is the default. |
| Turbo | Skip Helm's relay prompts for this project. A saved grant survives restarts. Only enable this for trusted projects, callers and programs. |
| Off | Block relay calls, cancel outstanding requests and revoke the browser pairing. |

Remove a saved launcher to stop using it. Permissions control relay dispatch. They do not bypass login, OS permissions, vendor confirmations, other Helm safety checks or quotas. External tools run with your user permissions. Codex receives a read-only sandbox flag, Claude receives a disabled tool list and Antigravity receives sandbox and plan flags. Custom executables must accept `--model ID`, read stdin and write stdout. Their own filesystem and network access depend on their configuration. The GGUF helper requires Python and llama-cpp-python. Local scheduling, process startup and robot animation consume no inference tokens. Cloud requests can consume subscription quota or incur charges.

### Use Helm beside ChatGPT

1. In Chrome or compatible Edge, open the extensions manager, enable developer mode and choose **Load unpacked**. Select the `helm-panel` directory shown under **AI connections → Other connections and advanced settings → Use alongside ChatGPT**.
2. Open the Helm side panel from the browser toolbar. In Helm, copy the pairing code and paste it only into the extension. A code authorizes text tasks for one project. Replace or revoke it from Helm. Pair again after restarting Helm.
3. Enter an assistant name and exact model ID or leave the fields blank for automatic selection. Type a prompt in the panel or right-click highlighted text on a page and choose **Use selection in Helm**. Review it and choose **Send to Helm**. Leave the panel open for the answer.
4. Project excerpts and memory are excluded from the default panel prompt. Enable the checkbox to include them. The selected program still runs in the workspace. The panel has no access to the desktop vault. It does not monitor conversations or intercept the ChatGPT Send button.

The panel communicates with Helm on localhost. Keep the session code private, especially in Turbo. The toolbar and context menu do not require ChatGPT credentials. Results appear in the side panel, independently of the conversation on the page.

### Agents Corner

Open **Team** at the top of a project. Locally animated robots show working, approval, waiting and sleeping states from Helm activity. Sleep indicates no active work recorded by Helm. It does not mean a computer or vendor app was put to sleep. The display respects the operating system's reduced-motion preference.

## Start without a provider API

**Local Relay** is the default desktop preset for new projects. It supports on-demand launchers and file exchange under Helm's app data directory. The relay needs no API key, MCP server, screen control or network service. Existing projects keep their provider settings. Selecting a relay agent in a mixed project does **not** restrict the rest of that project.

1. Choose **Open a project → Use my own AI** and select a trusted repository.
2. Send a request in **Chat**. Open **Add reply** in the top bar when a manual response is needed.
3. For any chat window, copy the prompt, review what you are sharing, send it to that assistant, and paste its full response into **Return reply**. Include any fenced action blocks. A specialist request or a follow-up from the lead may appear next.
4. For an alternative terminal worker, expand **Connect an installed assistant → Advanced**, select a channel and worker, then copy the command into PowerShell or a POSIX terminal. Run it from a trusted directory. Complete any command prefix before running it. Keep the terminal open. Repeat for the other channels, or answer those manually.

The default channels are `lead`, `builder` and `reviewer`. Agent settings let you change or share channels. Each request has a unique ID. A worker serves one channel serially. Independent channels can run in parallel. A waiting request does not prove that an external app is connected.

### Choose a worker

- **Offline GGUF** uses a local chat model with a compatible chat template. Install Node 22+, Python 3.10+ and `python -m pip install llama-cpp-python` in your chosen environment. Append your existing model's quoted path to the generated command, for example `'D:\Models\assistant.gguf'`. Helm downloads no weights. The helper loads the model for each request. Adjust `--context 8192 --max-output 1024` to fit the model and available RAM. This is the option for inference entirely on your computer.
- **Custom program** accepts an executable followed by arguments. It reads one UTF-8 prompt from stdin until EOF, writes only its final response to stdout and exits successfully. Send diagnostics to stderr. Use a native executable or an interpreter and script path. Shell aliases and Windows batch shims are not supported. Test the transport without a model by appending `node -e "process.stdin.resume(); process.stdin.on('end', () => console.log('Relay works'))"` to the command prefix.
- **Codex CLI and Claude Code** are optional command templates for compatible, installed executables. Verify their login, permissions and billing settings independently. These programs can send data to cloud providers and consume subscription quota or other paid usage. The worker passes a limited environment without provider key variables. It cannot control credentials stored by the external app. If the app has no compatible command or file interface, use the manual route.

### Delegate from the assistant you already use

You can start in an installed assistant and keep the final implementation there. For example, let Codex ask a planning specialist for a short design, then use Codex to implement the plan. Helm does the routing locally. The caller still uses quota to decide, send the task and read the result. Cloud workers use their own accounts. Helm cannot infer remaining quota or billing from an app's presence.

1. Start Helm Desktop, open a **Local Relay** project and select **Connect AI → Connect an installed assistant → Advanced**. Pick a channel such as `builder` and an installed worker. Assign a specialty and quota preference. Start the generated command in a trusted terminal. Keep it running. A worker listed as listening has started its relay process. That alone does not prove vendor login or quota availability.
2. For **Antigravity**, the worker runs `agy models` at startup. Leave IDs blank to advertise the returned IDs or specify a subset. Helm passes the chosen ID to a separate headless invocation with `--model`. This neither reads nor changes a GUI dropdown. The installed CLI must support the commands and output format. Restart the worker to refresh the list.
3. For **Codex CLI**, **Claude Code** or a **custom executable**, enter the exact supported model IDs. The worker substitutes the selected ID in the separate `{model}` argument, without shell evaluation. For a custom program supply its own model flag, for example `my-assistant --model '{model}'`. A blank list leaves these workers in channel-only mode, outside automatic model selection. A local GGUF worker is bound to its file, identified by the filename stem. Use unique names.
4. Run separate workers if models have different strengths or quota policies. Use **Reserve** to exclude a worker unless the calling assistant explicitly names its host. **Prefer** boosts a worker's score. These are user settings. Stopping a worker removes it from routing. Stale registrations expire after 15 seconds.
5. Under **Delegate from an existing assistant**, enter the caller's name matching the host name used by its workers. Merge the generated configuration into the caller's MCP settings, preserving existing entries. Codex uses TOML. For other hosts the desktop shows a JSON example, which may require adapting to the host. Reload the caller. Only the two relay tools are needed. Use this connection in place of the general Helm MCP integration for this project.
6. Tell the caller once, for example, “Use Helm to delegate independent planning and research. Keep implementation here. Ask for short, actionable findings.” A host must allow tool use and may require approval. Helm cannot force an assistant to initiate delegation.

The connector exposes `helm_team` for discovery, `helm_skills` for approved references and `helm_delegate` for one scoped task. For automatic selection, pass just an objective. To pin a target, supply a listed host and case-sensitive model ID. This example only works if the worker actually advertises `neon`.

```json
{"target":"antigravity","model":"neon","objective":"Plan the settings refactor in five bullets. Highlight migration risks."}
```

The router filters disabled channels, the caller, unavailable models and reserved hosts, then scores task specialty, role, preference, previous task outcomes and busy state. Ties between models in one worker use advertised order. Success history measures completed calls, not correctness. A named model never falls back to a different model. The result distinguishes the requested ID from the model reported by a supporting tool. If the program does not identify the model, `reportedModel` is null. A conflicting report is rejected. This check cannot recover quota already used by a program that ignored its flag.

For terminal-capable assistants without MCP, use the generated `node ...relay-client.mjs ...` command, appending either `team` or `delegate 'Plan the refactor' antigravity neon`. The project-bound client uses Helm Desktop's authenticated localhost bridge, with no standalone provider fallback. Workers communicate through files. Trust only local programs you control. The relay does not identify the owner of a local process cryptographically.

An assistant that only has a graphical model selector can still participate through manual handoff. It cannot appear as an automatically selectable model without a compatible command or adapter.

### Boundaries and file format

A relay-only project restricts Helm's agent roster to Local Relay. Missing or failing workers never trigger a paid provider retry. External programs run with the terminal user's permissions and working directory. Helm supplies project excerpts in the prompt, without granting the worker a sandbox or applying edits from text replies. Only use trusted workers and projects. A Head AI reply may ask Helm to delegate, save memory or run project checks.

Requests contain plaintext project context, potentially including source code. Keep the folder private and out of synced directories. Local processes with access to the folder can read prompts or submit replies. Jobs expire after at most 15 minutes. Normal completion or cancellation removes the exchange files. A crash can leave files behind. Stop workers before clearing stale files. Helm retains its normal project history separately.

For custom integrations, read `<id>.request.json` containing `id`, `channel`, `agent`, `prompt` and `expiresAt` (Unix milliseconds). Match the intended channel and ignore expired or removed jobs. Publish UTF-8 JSON such as `{"id":"<id>","text":"answer"}` by renaming a temporary file to `<id>.reply.json` in the same directory. Use `error` instead of `text` to signal failure. Replies are capped at 256 KiB of text. Routed jobs also carry a route with worker ID, host, model and channel. Replies must include the assigned workerId and model. See [the bundled worker](scripts/relay-worker.mjs) for locking and cancellation.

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

## AI access

Open **Team → AI access** to turn an assistant off for this project or all projects. Global Off wins and preserves any earlier project setting. Turning a provider back on does not grant credentials, change approval rules or restart cancelled tasks. Reserve remains a preference for automatic selection. Off also blocks explicitly named requests.

When restrictions are active, only identified relay workers can receive file requests. A channel with no eligible identified worker can still accept a manual reply inside Helm. Helm requests cancellation of affected work, but independent tools may already have used quota or continue running. Keep custom worker host labels accurate.

For the product roadmap and next development tasks, read [the development handover](docs/HANDOVER.md).
