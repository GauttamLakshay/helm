import { Discovery } from './discovery';
import { SkillForge } from './forge';
import { SkillStore } from './skills';
import { ExperienceStore } from './experience';
import { AvailabilityStore } from './availability';
import { EvolveStore } from './evolve';
import { canvasBoard, type CanvasBoard } from '../shared/canvas';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivityEventKind,
  ActivityEventRecord,
  AgentConfig,
  ApprovalRequest,
  ArtifactKeyframe,
  ArtifactRecord,
  AuditLogEntry,
  BenchmarkRunRecord,
  BudgetReservation,
  CompiledContextPacket,
  ContextLevel,
  DelegationDecision,
  EvidenceCacheEntry,
  EvidenceRef,
  FileLockRecord,
  HandoffRecord,
  HeadDelegationTrace,
  HeadMessageRecord,
  HeadMessageRole,
  HeadSessionRecord,
  HeadStateSnapshot,
  IndexedSymbol,
  MemoryEntry,
  NativeAgentSession,
  NativeExecutionTrigger,
  NativeQueueTask,
  NativeQueueTaskStatus,
  ProjectRecord,
  ProviderId,
  RoutingStatRecord,
  SnapshotRecord,
  StructuredHandoff,
  SupervisorComparisonRecord,
  SupervisorComparisonStrategy,
  SupervisorMessageRecord,
  SupervisorMode,
  SupervisorReport,
  TaskCategory,
  TaskRecord,
  TaskTestResult,
  TimelineEvent,
  TokenTelemetrySource,
  UsageRecord,
  UsageSummary,
  VerificationReport,
  WorkflowRunRecord,
} from '../shared/types';

function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export class HelmDB {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;
  readonly availability: AvailabilityStore;
  readonly experience: ExperienceStore;
  readonly evolve: EvolveStore;
  readonly skills: SkillStore;
  readonly forge: SkillForge;
  readonly discovery: Discovery;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.availability = new AvailabilityStore(this.db);
    this.experience = new ExperienceStore(this.db);
    this.evolve = new EvolveStore(this.db);
    this.skills = new SkillStore(this.db);
    this.forge = new SkillForge(this.db, this);
    this.evolve.attachForge(this.forge);
    this.skills.attachForge(this.forge);
    this.discovery = new Discovery(this.db,this);
  }

  close(): void {
    this.discovery.close();
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        operation_mode TEXT NOT NULL DEFAULT 'balanced',
        default_workflow_mode TEXT NOT NULL DEFAULT 'sequential',
        head_agent_id TEXT,
        supervisor_agent_id TEXT,
        supervisor_mode TEXT NOT NULL DEFAULT 'exception_only',
        max_delegation_rounds INTEGER NOT NULL DEFAULT 5,
        max_supervisor_rounds INTEGER NOT NULL DEFAULT 2,
        budget_tokens INTEGER NOT NULL DEFAULT 250000,
        budget_usd REAL NOT NULL DEFAULT 10.0,
        test_command TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_builds (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        record TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS app_builds_project ON app_builds(project_id);

      CREATE TABLE IF NOT EXISTS build_sources (
        build_id TEXT PRIMARY KEY REFERENCES app_builds(id) ON DELETE CASCADE, html TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS build_settings (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        journal TEXT, day TEXT, used INTEGER DEFAULT 0, daily_limit INTEGER
      );

      CREATE TABLE IF NOT EXISTS project_canvases (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        board TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS launch_settings (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        settings TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model TEXT NOT NULL,
        role TEXT NOT NULL,
        custom_role_label TEXT,
        instructions TEXT NOT NULL,
        reasoning_level TEXT NOT NULL DEFAULT 'medium',
        token_budget INTEGER NOT NULL DEFAULT 50000,
        max_output_tokens INTEGER NOT NULL DEFAULT 2048,
        permissions_json TEXT NOT NULL,
        tools_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        accent_color TEXT NOT NULL DEFAULT '#2dd4bf',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agents_project ON agents(project_id);

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        objective TEXT NOT NULL,
        mode TEXT NOT NULL,
        operation_mode TEXT NOT NULL,
        status TEXT NOT NULL,
        acceptance_criteria_json TEXT NOT NULL,
        max_iterations INTEGER NOT NULL DEFAULT 12,
        max_comm_rounds INTEGER NOT NULL DEFAULT 6,
        timeout_ms INTEGER NOT NULL DEFAULT 300000,
        iteration_count INTEGER NOT NULL DEFAULT 0,
        comm_round_count INTEGER NOT NULL DEFAULT 0,
        baseline_estimated_tokens INTEGER NOT NULL DEFAULT 0,
        actual_context_tokens_est INTEGER NOT NULL DEFAULT 0,
        git_snapshot_ref TEXT,
        summary TEXT,
        error TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_runs_project ON workflow_runs(project_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        depends_on_json TEXT NOT NULL,
        status TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 1,
        target_files_json TEXT NOT NULL,
        output_summary TEXT NOT NULL DEFAULT '',
        stream_text TEXT NOT NULL DEFAULT '',
        handoff_json TEXT,
        fingerprint TEXT,
        reused_from_task_id TEXT,
        test_result_json TEXT,
        session_id TEXT,
        worktree_path TEXT,
        branch_name TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_run ON tasks(run_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);

      CREATE TABLE IF NOT EXISTS handoffs (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        from_agent_id TEXT NOT NULL,
        to_agent_id TEXT,
        payload_json TEXT NOT NULL,
        context_tokens_est INTEGER NOT NULL DEFAULT 0,
        baseline_tokens_est INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_handoffs_run ON handoffs(run_id);

      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT,
        task_id TEXT,
        agent_id TEXT,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        data_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_project ON events(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS memory_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source_task_id TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        token_est INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memory_project ON memory_entries(project_id);

      CREATE TABLE IF NOT EXISTS usage_records (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT,
        task_id TEXT,
        agent_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER,
        output_tokens INTEGER,
        cached_input_tokens INTEGER,
        cache_write_tokens INTEGER,
        reasoning_tokens INTEGER,
        context_tokens_est INTEGER NOT NULL DEFAULT 0,
        reported_cost_usd REAL,
        estimated_cost_usd REAL,
        cost_source TEXT NOT NULL,
        usage_available INTEGER NOT NULL DEFAULT 1,
        simulated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_project ON usage_records(project_id);

      CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        command_or_path TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_approvals_project ON approval_requests(project_id, status);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        decision TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at DESC);

      CREATE TABLE IF NOT EXISTS task_cache (
        fingerprint TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        file_hashes_json TEXT NOT NULL,
        output_summary TEXT NOT NULL,
        handoff_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS file_locks (
        file_path TEXT NOT NULL,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        acquired_at TEXT NOT NULL,
        PRIMARY KEY (project_id, file_path)
      );

      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT,
        label TEXT NOT NULL,
        git_ref TEXT,
        file_count INTEGER NOT NULL DEFAULT 0,
        manifest_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS encrypted_secrets (
        provider_id TEXT PRIMARY KEY,
        cipher_b64 TEXT,
        hint TEXT,
        base_url TEXT,
        encryption_backend TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS context_index (
        file_path TEXT PRIMARY KEY,
        file_hash TEXT NOT NULL,
        symbols_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS context_packets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        packet_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_packets_project ON context_packets(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS budget_reservations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        reserved_tokens INTEGER NOT NULL,
        reserved_usd REAL,
        actual_tokens INTEGER,
        actual_usd REAL,
        token_source TEXT NOT NULL,
        cost_class TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        reconciled_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_res_project ON budget_reservations(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS provider_limits (
        provider_id TEXT PRIMARY KEY,
        max_tokens INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS routing_stats (
        provider_id TEXT NOT NULL,
        model TEXT NOT NULL,
        category TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        successes INTEGER NOT NULL DEFAULT 0,
        test_passes INTEGER NOT NULL DEFAULT 0,
        test_runs INTEGER NOT NULL DEFAULT 0,
        user_accepted INTEGER NOT NULL DEFAULT 0,
        user_rejected INTEGER NOT NULL DEFAULT 0,
        reworks INTEGER NOT NULL DEFAULT 0,
        avg_latency_ms INTEGER NOT NULL DEFAULT 0,
        avg_tokens INTEGER,
        avg_cost_usd REAL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (provider_id, model, category)
      );

      CREATE TABLE IF NOT EXISTS memory_meta (
        entry_id TEXT PRIMARY KEY REFERENCES memory_entries(id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        file_refs_json TEXT NOT NULL,
        file_hashes_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS benchmark_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_title TEXT NOT NULL,
        category TEXT NOT NULL,
        simulated INTEGER NOT NULL DEFAULT 1,
        metrics_json TEXT NOT NULL,
        delta_vs_naive_pct REAL,
        delta_vs_direct_pct REAL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bench_project ON benchmark_runs(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS head_sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        active_head_agent_id TEXT,
        provider_sessions_json TEXT NOT NULL DEFAULT '{}',
        summary TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_head_sessions_project ON head_sessions(project_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS head_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES head_sessions(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        agent_id TEXT,
        provider_id TEXT,
        model TEXT,
        content TEXT NOT NULL,
        delegations_json TEXT NOT NULL DEFAULT '[]',
        verification_json TEXT,
        advisory_json TEXT,
        context_tokens_est INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER,
        output_tokens INTEGER,
        reported_cost_usd REAL,
        estimated_cost_usd REAL,
        simulated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_head_messages_session ON head_messages(session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS activity_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        agent_id TEXT,
        task_id TEXT,
        path TEXT,
        file_hash TEXT,
        summary TEXT NOT NULL,
        data_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_activity_project ON activity_events(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS evidence_cache (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        requirement_id TEXT NOT NULL,
        cache_key TEXT NOT NULL,
        file_hashes_json TEXT NOT NULL,
        artifact_hashes_json TEXT NOT NULL,
        verification_method TEXT NOT NULL,
        result TEXT NOT NULL,
        summary TEXT NOT NULL,
        limitations TEXT NOT NULL DEFAULT '',
        invalidated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_evidence_project ON evidence_cache(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_evidence_key ON evidence_cache(project_id, cache_key);

      CREATE TABLE IF NOT EXISTS supervisor_reports (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        trigger TEXT NOT NULL,
        mode TEXT NOT NULL,
        context_level INTEGER NOT NULL DEFAULT 2,
        completed_tasks_json TEXT NOT NULL DEFAULT '[]',
        relevant_changes_json TEXT NOT NULL DEFAULT '[]',
        verification_summary TEXT NOT NULL DEFAULT '',
        confirmed_problems_json TEXT NOT NULL DEFAULT '[]',
        potential_problems_json TEXT NOT NULL DEFAULT '[]',
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        recommended_actions_json TEXT NOT NULL DEFAULT '[]',
        head_decisions_needed_json TEXT NOT NULL DEFAULT '[]',
        observed_vs_inferred_note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        supervisor_agent_id TEXT,
        provider_id TEXT,
        model TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        token_source TEXT NOT NULL DEFAULT 'unavailable',
        reported_cost_usd REAL,
        estimated_cost_usd REAL,
        simulated INTEGER NOT NULL DEFAULT 0,
        sent_to_head INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sup_reports_project ON supervisor_reports(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS supervisor_messages (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        agent_id TEXT,
        provider_id TEXT,
        model TEXT,
        content TEXT NOT NULL,
        context_level INTEGER NOT NULL DEFAULT 2,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        report_id TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        token_source TEXT NOT NULL DEFAULT 'unavailable',
        reported_cost_usd REAL,
        estimated_cost_usd REAL,
        simulated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sup_messages_project ON supervisor_messages(project_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS artifact_index (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        relative_path TEXT NOT NULL,
        kind TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duplicate_of TEXT,
        keyframes_json TEXT NOT NULL DEFAULT '[]',
        media_warning TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, relative_path)
      );
      CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifact_index(project_id);

      CREATE TABLE IF NOT EXISTS supervisor_comparisons (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_title TEXT NOT NULL,
        simulated INTEGER NOT NULL DEFAULT 1,
        results_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sup_comp_project ON supervisor_comparisons(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS native_sessions (
        session_id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        capabilities_json TEXT NOT NULL DEFAULT '[]',
        workspace_path TEXT NOT NULL DEFAULT '',
        execution_trigger TEXT NOT NULL DEFAULT 'agent_initiated_inbox',
        status TEXT NOT NULL DEFAULT 'online',
        last_heartbeat_at TEXT NOT NULL,
        registered_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_native_sessions_app ON native_sessions(app_id, last_heartbeat_at DESC);

      CREATE TABLE IF NOT EXISTS native_tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        from_agent TEXT NOT NULL,
        to_agent TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'developer',
        objective TEXT NOT NULL,
        context_digest TEXT NOT NULL DEFAULT '',
        files_json TEXT NOT NULL DEFAULT '[]',
        allow_write INTEGER NOT NULL DEFAULT 0,
        allowed_files_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        progress_note TEXT NOT NULL DEFAULT '',
        assigned_session_id TEXT,
        result_summary TEXT NOT NULL DEFAULT '',
        changed_files_json TEXT NOT NULL DEFAULT '[]',
        diff_summary TEXT NOT NULL DEFAULT '',
        verification_evidence TEXT NOT NULL DEFAULT '',
        supervisor_report_id TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_native_tasks_to ON native_tasks(to_agent, status, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_native_tasks_project ON native_tasks(project_id, created_at DESC);
    `);

    // Non-destructive column migrations for older databases.
    const cols = this.db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'relay_only')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN relay_only INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.some((c) => c.name === 'head_agent_id')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN head_agent_id TEXT;');
    }
    if (!cols.some((c) => c.name === 'max_delegation_rounds')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN max_delegation_rounds INTEGER NOT NULL DEFAULT 5;');
    }
    if (!cols.some((c) => c.name === 'supervisor_agent_id')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN supervisor_agent_id TEXT;');
    }
    if (!cols.some((c) => c.name === 'supervisor_mode')) {
      this.db.exec("ALTER TABLE projects ADD COLUMN supervisor_mode TEXT NOT NULL DEFAULT 'exception_only';");
    }
    if (!cols.some((c) => c.name === 'max_supervisor_rounds')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN max_supervisor_rounds INTEGER NOT NULL DEFAULT 2;');
    }
  }

  // ---------------- Projects ----------------

  listProjects(): ProjectRecord[] {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map(mapProject);
  }

  appBuilds(projectId:string): import('../shared/build').AppBuild[] {
    const rows = this.db.prepare('SELECT record FROM app_builds WHERE project_id = ? ORDER BY rowid DESC LIMIT 25')
      .all(projectId) as {record:string}[];
    return rows.map(row => JSON.parse(row.record));
  }

  saveAppBuild(projectId:string, build:import('../shared/build').AppBuild, source:string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO app_builds (id, project_id, record) VALUES (?, ?, ?)')
        .run(build.id,projectId,JSON.stringify(build));
      this.db.prepare('INSERT INTO build_sources VALUES (?,?)').run(build.id,source);
      this.db.exec('COMMIT');
    } catch(e) { this.db.exec('ROLLBACK'); throw e; }
  }

  checkFeature(id:string,index:number,done:boolean) {
    const row=this.db.prepare('SELECT record FROM app_builds WHERE id=?').get(id) as {record:string}|undefined;
    const build:import('../shared/build').AppBuild|undefined=row ? JSON.parse(row.record) : undefined;
    if(!Number.isInteger(index)||!build?.tasks?.[index]||typeof done!=='boolean') throw Error('Unknown build check.');
    build.tasks[index].done=done;
    this.db.prepare('UPDATE app_builds SET record=? WHERE id=?').run(JSON.stringify(build),id);
  }

  buildSource(projectId:string,id:string) {
    const row=this.db.prepare('SELECT html FROM build_sources JOIN app_builds ON build_id=id WHERE project_id=? AND id=?')
      .get(projectId,id) as {html:string}|undefined;
    return row?.html;
  }

  buildJournal(projectId:string): import('../shared/build').BuildJournal | undefined {
    const row=this.db.prepare('SELECT journal FROM build_settings WHERE project_id=?').get(projectId) as {journal:string|null}|undefined;
    return row?.journal ? JSON.parse(row.journal) : undefined;
  }

  setBuildJournal(projectId:string, journal:import('../shared/build').BuildJournal) {
    this.db.prepare('INSERT INTO build_settings(project_id,journal) VALUES (?,?) ON CONFLICT(project_id) DO UPDATE SET journal=excluded.journal')
      .run(projectId,JSON.stringify(journal));
  }

  buildQuota(projectId:string):import('../shared/build').BuildQuota {
    const row=this.db.prepare("SELECT daily_limit AS cap, CASE WHEN day=date('now') THEN used ELSE 0 END AS used FROM build_settings WHERE project_id=?")
      .get(projectId) as {cap:number|null;used:number}|undefined;
    return {limit:row?.cap ?? null,used:row?.used ?? 0};
  }

  setBuildLimit(projectId:string,limit:number|null) {
    if(limit!==null && (!Number.isInteger(limit)||limit<0||limit>10000)) throw Error('Invalid daily call limit.');
    this.db.prepare('INSERT INTO build_settings(project_id,daily_limit) VALUES (?,?) ON CONFLICT(project_id) DO UPDATE SET daily_limit=excluded.daily_limit')
      .run(projectId,limit);
  }

  countBuildRequest(projectId:string) {
    this.db.prepare('INSERT OR IGNORE INTO build_settings(project_id) VALUES (?)').run(projectId);
    const result=this.db.prepare(`
      UPDATE build_settings SET used=CASE WHEN day=date('now') THEN used+1 ELSE 1 END, day=date('now')
      WHERE project_id=? AND (daily_limit IS NULL OR daily_limit>CASE WHEN day=date('now') THEN used ELSE 0 END)
    `).run(projectId);
    if (!result.changes) throw Error('Daily Build call limit reached. Use a template or change the limit in Options.');
  }

  loadCanvas(projectId: string): CanvasBoard {
    if (!this.getProject(projectId)) throw new Error('Unknown project.');
    const row = this.db.prepare('SELECT board FROM project_canvases WHERE project_id = ?').get(projectId) as {board:string} | undefined;
    return row ? canvasBoard.parse(JSON.parse(row.board)) : {x: 0, y: 0, zoom: 1, cards: []};
  }

  saveCanvas(projectId: string, board: CanvasBoard) {
    if (!this.getProject(projectId)) throw new Error('Unknown project.');
    this.db.prepare('INSERT OR REPLACE INTO project_canvases (project_id, board) VALUES (?, ?)')
      .run(projectId, JSON.stringify(canvasBoard.parse(board)));
  }

  launchSettings(projectId: string): import('../shared/types').LaunchSettings {
    const row = this.db.prepare('SELECT settings FROM launch_settings WHERE project_id = ?').get(projectId) as {settings: string} | undefined;
    return row ? JSON.parse(row.settings) : { access: 'ask', profiles: [] };
  }

  saveLaunchSettings(projectId: string, settings: import('../shared/types').LaunchSettings) {
    if (!this.getProject(projectId)?.relayOnly) throw new Error('Select a Local Relay project.');
    this.db.prepare('INSERT OR REPLACE INTO launch_settings (project_id, settings) VALUES (?, ?)').run(projectId, JSON.stringify(settings));
  }

  getProject(id: string): ProjectRecord | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapProject(row) : null;
  }

  insertProject(
    project: Omit<ProjectRecord, 'id' | 'createdAt' | 'updatedAt' | 'headAgentId' | 'supervisorAgentId' | 'supervisorMode' | 'maxDelegationRounds' | 'maxSupervisorRounds'> & {
      id?: string;
      headAgentId?: string | null;
      supervisorAgentId?: string | null;
      supervisorMode?: SupervisorMode;
      maxDelegationRounds?: number;
      maxSupervisorRounds?: number;
    }
  ): ProjectRecord {
    const id = project.id ?? newId('proj');
    const ts = nowIso();
    const maxRounds = Math.max(1, Math.min(20, Math.round(project.maxDelegationRounds ?? 5)));
    const maxSupRounds = Math.max(1, Math.min(10, Math.round(project.maxSupervisorRounds ?? 2)));
    const supMode: SupervisorMode = project.supervisorMode ?? 'exception_only';
    this.db
      .prepare(
        `INSERT INTO projects (id, name, workspace_path, operation_mode, default_workflow_mode, head_agent_id, supervisor_agent_id, supervisor_mode, max_delegation_rounds, max_supervisor_rounds, budget_tokens, budget_usd, test_command, created_at, updated_at, relay_only)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        project.name,
        project.workspacePath,
        project.operationMode,
        project.defaultWorkflowMode,
        project.headAgentId ?? null,
        project.supervisorAgentId ?? null,
        supMode,
        maxRounds,
        maxSupRounds,
        project.budgetTokens,
        project.budgetUsd,
        project.testCommand,
        ts,
        ts,
        project.relayOnly ? 1 : 0
      );
    return this.getProject(id)!;
  }

  updateProject(
    id: string,
    patch: Partial<
      Pick<
        ProjectRecord,
        | 'name'
        | 'operationMode'
        | 'defaultWorkflowMode'
        | 'headAgentId'
        | 'supervisorAgentId'
        | 'supervisorMode'
        | 'maxDelegationRounds'
        | 'maxSupervisorRounds'
        | 'budgetTokens'
        | 'budgetUsd'
        | 'testCommand'
      >
    >
  ): ProjectRecord {
    const current = this.getProject(id);
    if (!current) throw new Error(`Project not found: ${id}`);
    const next = { ...current, ...patch, updatedAt: nowIso() };
    const maxRounds = Math.max(1, Math.min(20, Math.round(next.maxDelegationRounds ?? 5)));
    const maxSupRounds = Math.max(1, Math.min(10, Math.round(next.maxSupervisorRounds ?? 2)));
    this.db
      .prepare(
        `UPDATE projects SET name = ?, operation_mode = ?, default_workflow_mode = ?, head_agent_id = ?, supervisor_agent_id = ?, supervisor_mode = ?, max_delegation_rounds = ?, max_supervisor_rounds = ?, budget_tokens = ?, budget_usd = ?, test_command = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.name,
        next.operationMode,
        next.defaultWorkflowMode,
        next.headAgentId ?? null,
        next.supervisorAgentId ?? null,
        next.supervisorMode ?? 'exception_only',
        maxRounds,
        maxSupRounds,
        next.budgetTokens,
        next.budgetUsd,
        next.testCommand,
        next.updatedAt,
        id
      );
    return this.getProject(id)!;
  }

  deleteProject(id: string): void {
    this.discovery.stop(id);
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }

  touchProject(id: string): void {
    this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(nowIso(), id);
  }

  // ---------------- Agents ----------------

  listAgents(projectId: string): AgentConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM agents WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map(mapAgent);
  }

  getAgent(id: string): AgentConfig | null {
    const row = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapAgent(row) : null;
  }

  upsertAgent(agent: Omit<AgentConfig, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): AgentConfig {
    const id = agent.id ?? newId('agt');
    const existing = this.getAgent(id);
    if (existing && existing.projectId !== agent.projectId) throw new Error('Agent belongs to another project.');
    if (this.getProject(agent.projectId)?.relayOnly && agent.providerId !== 'relay') {
      throw new Error('This project only accepts Local Relay agents.');
    }
    if (agent.providerId === 'relay' && !/^[a-z][a-z0-9_-]{0,47}$/.test(agent.model)) {
      throw new Error('Use a lowercase channel name starting with a letter (1–48 letters, digits, hyphens or underscores).');
    }
    const ts = nowIso();
    if (existing) {
      this.db
        .prepare(
          `UPDATE agents SET name = ?, provider_id = ?, model = ?, role = ?, custom_role_label = ?, instructions = ?,
           reasoning_level = ?, token_budget = ?, max_output_tokens = ?, permissions_json = ?, tools_json = ?,
           enabled = ?, sort_order = ?, accent_color = ?, updated_at = ? WHERE id = ?`
        )
        .run(
          agent.name,
          agent.providerId,
          agent.model,
          agent.role,
          agent.customRoleLabel ?? null,
          agent.instructions,
          agent.reasoningLevel,
          agent.tokenBudget,
          agent.maxOutputTokens,
          JSON.stringify(agent.permissions),
          JSON.stringify(agent.tools),
          agent.enabled ? 1 : 0,
          agent.sortOrder,
          agent.accentColor,
          ts,
          id
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO agents (id, project_id, name, provider_id, model, role, custom_role_label, instructions,
           reasoning_level, token_budget, max_output_tokens, permissions_json, tools_json, enabled, sort_order, accent_color, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          agent.projectId,
          agent.name,
          agent.providerId,
          agent.model,
          agent.role,
          agent.customRoleLabel ?? null,
          agent.instructions,
          agent.reasoningLevel,
          agent.tokenBudget,
          agent.maxOutputTokens,
          JSON.stringify(agent.permissions),
          JSON.stringify(agent.tools),
          agent.enabled ? 1 : 0,
          agent.sortOrder,
          agent.accentColor,
          ts,
          ts
        );
    }
    this.touchProject(agent.projectId);
    return this.getAgent(id)!;
  }

  deleteAgent(id: string): void {
    const existing = this.getAgent(id);
    this.db.prepare('DELETE FROM agents WHERE id = ?').run(id);
    if (existing) {
      this.db.prepare('UPDATE projects SET head_agent_id = NULL WHERE id = ? AND head_agent_id = ?').run(existing.projectId, id);
      this.db.prepare('UPDATE projects SET supervisor_agent_id = NULL WHERE id = ? AND supervisor_agent_id = ?').run(existing.projectId, id);
      this.db.prepare('UPDATE head_sessions SET active_head_agent_id = NULL WHERE project_id = ? AND active_head_agent_id = ?').run(existing.projectId, id);
    }
    if (existing) this.touchProject(existing.projectId);
  }

  // ---------------- Workflow Runs ----------------

  listRuns(projectId: string): WorkflowRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM workflow_runs WHERE project_id = ? ORDER BY started_at DESC LIMIT 50')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map(mapRun);
  }

  getRun(id: string): WorkflowRunRecord | null {
    const row = this.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapRun(row) : null;
  }

  insertRun(run: Omit<WorkflowRunRecord, 'id'> & { id?: string }): WorkflowRunRecord {
    const id = run.id ?? newId('run');
    this.db
      .prepare(
        `INSERT INTO workflow_runs (id, project_id, objective, mode, operation_mode, status, acceptance_criteria_json,
         max_iterations, max_comm_rounds, timeout_ms, iteration_count, comm_round_count, baseline_estimated_tokens,
         actual_context_tokens_est, git_snapshot_ref, summary, error, started_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        run.projectId,
        run.objective,
        run.mode,
        run.operationMode,
        run.status,
        JSON.stringify(run.acceptanceCriteria),
        run.maxIterations,
        run.maxCommRounds,
        run.timeoutMs,
        run.iterationCount,
        run.commRoundCount,
        run.baselineEstimatedTokens,
        run.actualContextTokensEst,
        run.gitSnapshotRef,
        run.summary,
        run.error,
        run.startedAt,
        run.completedAt
      );
    this.touchProject(run.projectId);
    return this.getRun(id)!;
  }

  updateRun(id: string, patch: Partial<WorkflowRunRecord>): WorkflowRunRecord {
    const current = this.getRun(id);
    if (!current) throw new Error(`Run not found: ${id}`);
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE workflow_runs SET status = ?, acceptance_criteria_json = ?, iteration_count = ?, comm_round_count = ?,
         baseline_estimated_tokens = ?, actual_context_tokens_est = ?, git_snapshot_ref = ?, summary = ?, error = ?, completed_at = ?
         WHERE id = ?`
      )
      .run(
        next.status,
        JSON.stringify(next.acceptanceCriteria),
        next.iterationCount,
        next.commRoundCount,
        next.baselineEstimatedTokens,
        next.actualContextTokensEst,
        next.gitSnapshotRef,
        next.summary,
        next.error,
        next.completedAt,
        id
      );
    return this.getRun(id)!;
  }

  // ---------------- Tasks ----------------

  listTasksForRun(runId: string): TaskRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE run_id = ? ORDER BY priority DESC, created_at ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return rows.map(mapTask);
  }

  listTasksForProject(projectId: string, limit = 150): TaskRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map(mapTask);
  }

  getTask(id: string): TaskRecord | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapTask(row) : null;
  }

  insertTask(task: Omit<TaskRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string }): TaskRecord {
    const id = task.id ?? newId('task');
    const createdAt = task.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO tasks (id, run_id, project_id, title, description, agent_id, depends_on_json, status, priority,
         attempts, max_retries, target_files_json, output_summary, stream_text, handoff_json, fingerprint,
         reused_from_task_id, test_result_json, session_id, worktree_path, branch_name, error, created_at, started_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        task.runId,
        task.projectId,
        task.title,
        task.description,
        task.agentId,
        JSON.stringify(task.dependsOn),
        task.status,
        task.priority,
        task.attempts,
        task.maxRetries,
        JSON.stringify(task.targetFiles),
        task.outputSummary,
        task.streamText,
        task.handoff ? JSON.stringify(task.handoff) : null,
        task.fingerprint,
        task.reusedFromTaskId,
        task.testResult ? JSON.stringify(task.testResult) : null,
        task.sessionId,
        task.worktreePath,
        task.branchName,
        task.error,
        createdAt,
        task.startedAt,
        task.completedAt
      );
    return this.getTask(id)!;
  }

  updateTask(id: string, patch: Partial<TaskRecord>): TaskRecord {
    const current = this.getTask(id);
    if (!current) throw new Error(`Task not found: ${id}`);
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE tasks SET agent_id = ?, status = ?, attempts = ?, target_files_json = ?, output_summary = ?, stream_text = ?,
         handoff_json = ?, fingerprint = ?, reused_from_task_id = ?, test_result_json = ?, session_id = ?,
         worktree_path = ?, branch_name = ?, error = ?, started_at = ?, completed_at = ? WHERE id = ?`
      )
      .run(
        next.agentId,
        next.status,
        next.attempts,
        JSON.stringify(next.targetFiles),
        next.outputSummary,
        next.streamText,
        next.handoff ? JSON.stringify(next.handoff) : null,
        next.fingerprint,
        next.reusedFromTaskId,
        next.testResult ? JSON.stringify(next.testResult) : null,
        next.sessionId,
        next.worktreePath,
        next.branchName,
        next.error,
        next.startedAt,
        next.completedAt,
        id
      );
    return this.getTask(id)!;
  }

  // ---------------- Handoffs ----------------

  insertHandoff(h: Omit<HandoffRecord, 'id' | 'createdAt'>): HandoffRecord {
    const id = newId('hoff');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO handoffs (id, run_id, task_id, from_agent_id, to_agent_id, payload_json, context_tokens_est, baseline_tokens_est, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        h.runId,
        h.taskId,
        h.fromAgentId,
        h.toAgentId,
        JSON.stringify(h.payload),
        h.contextTokensEst,
        h.baselineTokensEst,
        ts
      );
    return { ...h, id, createdAt: ts };
  }

  listHandoffsForRun(runId: string): HandoffRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM handoffs WHERE run_id = ? ORDER BY created_at ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      runId: String(r.run_id),
      taskId: String(r.task_id),
      fromAgentId: String(r.from_agent_id),
      toAgentId: r.to_agent_id ? String(r.to_agent_id) : null,
      payload: JSON.parse(String(r.payload_json)) as StructuredHandoff,
      contextTokensEst: Number(r.context_tokens_est),
      baselineTokensEst: Number(r.baseline_tokens_est),
      createdAt: String(r.created_at),
    }));
  }

  // ---------------- Events ----------------

  insertEvent(e: Omit<TimelineEvent, 'id' | 'createdAt'>): TimelineEvent {
    const id = newId('evt');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO events (id, project_id, run_id, task_id, agent_id, type, message, data_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, e.projectId, e.runId, e.taskId, e.agentId, e.type, e.message, e.data ? JSON.stringify(e.data) : null, ts);
    return { ...e, id, createdAt: ts };
  }

  listEvents(projectId: string, runId?: string, limit = 250): TimelineEvent[] {
    const rows = runId
      ? (this.db
          .prepare('SELECT * FROM events WHERE project_id = ? AND run_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(projectId, runId, limit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM events WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(projectId, limit) as Array<Record<string, unknown>>);
    return rows.reverse().map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      runId: r.run_id ? String(r.run_id) : null,
      taskId: r.task_id ? String(r.task_id) : null,
      agentId: r.agent_id ? String(r.agent_id) : null,
      type: String(r.type) as TimelineEvent['type'],
      message: String(r.message),
      data: r.data_json ? (JSON.parse(String(r.data_json)) as Record<string, unknown>) : null,
      createdAt: String(r.created_at),
    }));
  }

  // ---------------- Memory ----------------

  listMemory(projectId: string): MemoryEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM memory_entries WHERE project_id = ? ORDER BY pinned DESC, updated_at DESC')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      category: String(r.category) as MemoryEntry['category'],
      title: String(r.title),
      content: String(r.content),
      sourceTaskId: r.source_task_id ? String(r.source_task_id) : null,
      pinned: Boolean(r.pinned),
      tokenEst: Number(r.token_est),
      updatedAt: String(r.updated_at),
    }));
  }

  upsertMemory(entry: Omit<MemoryEntry, 'id' | 'updatedAt'> & { id?: string }): MemoryEntry {
    const id = entry.id ?? newId('mem');
    const ts = nowIso();
    const existing = this.db.prepare('SELECT id FROM memory_entries WHERE id = ?').get(id);
    if (existing) {
      this.db
        .prepare(
          `UPDATE memory_entries SET category = ?, title = ?, content = ?, source_task_id = ?, pinned = ?, token_est = ?, updated_at = ? WHERE id = ?`
        )
        .run(entry.category, entry.title, entry.content, entry.sourceTaskId, entry.pinned ? 1 : 0, entry.tokenEst, ts, id);
    } else {
      this.db
        .prepare(
          `INSERT INTO memory_entries (id, project_id, category, title, content, source_task_id, pinned, token_est, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, entry.projectId, entry.category, entry.title, entry.content, entry.sourceTaskId, entry.pinned ? 1 : 0, entry.tokenEst, ts);
    }
    return { ...entry, id, updatedAt: ts };
  }

  deleteMemory(id: string): void {
    this.db.prepare('DELETE FROM memory_entries WHERE id = ?').run(id);
  }

  // ---------------- Usage ----------------

  insertUsage(u: Omit<UsageRecord, 'id' | 'createdAt'>): UsageRecord {
    const id = newId('usg');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO usage_records (id, project_id, run_id, task_id, agent_id, provider_id, model,
         input_tokens, output_tokens, cached_input_tokens, cache_write_tokens, reasoning_tokens,
         context_tokens_est, reported_cost_usd, estimated_cost_usd, cost_source, usage_available, simulated, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        u.projectId,
        u.runId,
        u.taskId,
        u.agentId,
        u.providerId,
        u.model,
        u.inputTokens,
        u.outputTokens,
        u.cachedInputTokens,
        u.cacheWriteTokens,
        u.reasoningTokens,
        u.contextTokensEst,
        u.reportedCostUsd,
        u.estimatedCostUsd,
        u.costSource,
        u.usageAvailable ? 1 : 0,
        u.simulated ? 1 : 0,
        ts
      );
    return { ...u, id, createdAt: ts };
  }

  getUsageSummary(projectId: string): UsageSummary {
    const project = this.getProject(projectId);
    const agents = this.listAgents(projectId);
    const agentMap = new Map(agents.map((a) => [a.id, a]));
    const rows = this.db
      .prepare('SELECT * FROM usage_records WHERE project_id = ?')
      .all(projectId) as Array<Record<string, unknown>>;

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCachedInputTokens = 0;
    let totalCacheWriteTokens = 0;
    let totalReasoningTokens = 0;
    let totalContextTokensEst = 0;
    let reportedSum = 0;
    let hasReportedCost = false;
    let estimatedSum = 0;
    let hasEstimatedCost = false;
    let hasUnavailableUsage = false;
    let hasSimulatedUsage = false;

    const providerAgg = new Map<
      ProviderId,
      {
        providerId: ProviderId;
        requests: number;
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
        anyUsage: boolean;
        reportedCost: number;
        hasReported: boolean;
        estimatedCost: number;
        hasEstimated: boolean;
        simulated: boolean;
      }
    >();

    const agentAgg = new Map<
      string,
      {
        agentId: string;
        agentName: string;
        providerId: ProviderId;
        model: string;
        requests: number;
        inputTokens: number;
        outputTokens: number;
        contextTokensEst: number;
        anyUsage: boolean;
        reportedCost: number;
        hasReported: boolean;
        estimatedCost: number;
        hasEstimated: boolean;
        tokenBudget: number;
        simulated: boolean;
      }
    >();

    for (const r of rows) {
      const providerId = String(r.provider_id) as ProviderId;
      const agentId = String(r.agent_id);
      const model = String(r.model);
      const usageAvailable = Boolean(r.usage_available);
      const simulated = Boolean(r.simulated);
      const inp = r.input_tokens === null ? null : Number(r.input_tokens);
      const out = r.output_tokens === null ? null : Number(r.output_tokens);
      const cached = r.cached_input_tokens === null ? null : Number(r.cached_input_tokens);
      const cacheWrite = r.cache_write_tokens === null ? null : Number(r.cache_write_tokens);
      const reasoning = r.reasoning_tokens === null ? null : Number(r.reasoning_tokens);
      const ctxEst = Number(r.context_tokens_est ?? 0);
      const repCost = r.reported_cost_usd === null ? null : Number(r.reported_cost_usd);
      const estCost = r.estimated_cost_usd === null ? null : Number(r.estimated_cost_usd);

      if (!usageAvailable) hasUnavailableUsage = true;
      if (simulated) hasSimulatedUsage = true;

      if (inp !== null) totalInputTokens += inp;
      if (out !== null) totalOutputTokens += out;
      if (cached !== null) totalCachedInputTokens += cached;
      if (cacheWrite !== null) totalCacheWriteTokens += cacheWrite;
      if (reasoning !== null) totalReasoningTokens += reasoning;
      totalContextTokensEst += ctxEst;
      if (repCost !== null) {
        reportedSum += repCost;
        hasReportedCost = true;
      }
      if (estCost !== null) {
        estimatedSum += estCost;
        hasEstimatedCost = true;
      }

      const p = providerAgg.get(providerId) ?? {
        providerId,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        anyUsage: false,
        reportedCost: 0,
        hasReported: false,
        estimatedCost: 0,
        hasEstimated: false,
        simulated: false,
      };
      p.requests += 1;
      if (usageAvailable && inp !== null) {
        p.inputTokens += inp;
        p.anyUsage = true;
      }
      if (usageAvailable && out !== null) {
        p.outputTokens += out;
        p.anyUsage = true;
      }
      if (cached !== null) p.cachedTokens += cached;
      if (repCost !== null) {
        p.reportedCost += repCost;
        p.hasReported = true;
      }
      if (estCost !== null) {
        p.estimatedCost += estCost;
        p.hasEstimated = true;
      }
      if (simulated) p.simulated = true;
      providerAgg.set(providerId, p);

      const agentInfo = agentMap.get(agentId);
      const a = agentAgg.get(agentId) ?? {
        agentId,
        agentName: agentInfo?.name ?? agentId,
        providerId,
        model,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        contextTokensEst: 0,
        anyUsage: false,
        reportedCost: 0,
        hasReported: false,
        estimatedCost: 0,
        hasEstimated: false,
        tokenBudget: agentInfo?.tokenBudget ?? 0,
        simulated: false,
      };
      a.requests += 1;
      a.contextTokensEst += ctxEst;
      if (usageAvailable && inp !== null) {
        a.inputTokens += inp;
        a.anyUsage = true;
      }
      if (usageAvailable && out !== null) {
        a.outputTokens += out;
        a.anyUsage = true;
      }
      if (repCost !== null) {
        a.reportedCost += repCost;
        a.hasReported = true;
      }
      if (estCost !== null) {
        a.estimatedCost += estCost;
        a.hasEstimated = true;
      }
      if (simulated) a.simulated = true;
      agentAgg.set(agentId, a);
    }

    const taskCounts = this.db
      .prepare(
        `SELECT status, COUNT(*) as cnt FROM tasks WHERE project_id = ? GROUP BY status`
      )
      .all(projectId) as Array<{ status: string; cnt: number }>;
    const completedTasks = Number(taskCounts.find((t) => t.status === 'completed')?.cnt ?? 0);
    const failedTasks = Number(taskCounts.find((t) => t.status === 'failed')?.cnt ?? 0);

    const runBaselineRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(baseline_estimated_tokens), 0) as base_sum, COALESCE(SUM(actual_context_tokens_est), 0) as act_sum
         FROM workflow_runs WHERE project_id = ?`
      )
      .get(projectId) as { base_sum: number; act_sum: number };

    const baselineEstimatedTokens = Number(runBaselineRow.base_sum ?? 0);
    const measuredContext = Number(runBaselineRow.act_sum ?? 0);
    const measuredDeltaTokens = Math.max(0, baselineEstimatedTokens - measuredContext);
    const efficiencyRatioPct =
      baselineEstimatedTokens > 0
        ? Number((((baselineEstimatedTokens - measuredContext) / baselineEstimatedTokens) * 100).toFixed(1))
        : null;

    const budgetTokens = project?.budgetTokens ?? 0;
    const budgetUsd = project?.budgetUsd ?? 0;
    const combinedCost = hasReportedCost || hasEstimatedCost ? (hasReportedCost ? reportedSum : 0) + (hasEstimatedCost ? estimatedSum : 0) : null;

    return {
      totalInputTokens,
      totalOutputTokens,
      totalCachedInputTokens,
      totalCacheWriteTokens,
      totalReasoningTokens,
      totalContextTokensEst,
      reportedCostUsd: hasReportedCost ? Number(reportedSum.toFixed(6)) : null,
      estimatedCostUsd: hasEstimatedCost ? Number(estimatedSum.toFixed(6)) : null,
      hasUnavailableUsage,
      hasSimulatedUsage,
      budgetTokens,
      budgetUsd,
      tokensRemaining: Math.max(0, budgetTokens - (totalInputTokens + totalOutputTokens)),
      budgetUsdRemaining: combinedCost !== null ? Number(Math.max(0, budgetUsd - combinedCost).toFixed(6)) : null,
      completedTasks,
      failedTasks,
      baselineEstimatedTokens,
      measuredDeltaTokens,
      efficiencyRatioPct,
      byProvider: Array.from(providerAgg.values()).map((p) => ({
        providerId: p.providerId,
        requests: p.requests,
        inputTokens: p.anyUsage ? p.inputTokens : null,
        outputTokens: p.anyUsage ? p.outputTokens : null,
        cachedTokens: p.anyUsage ? p.cachedTokens : null,
        reportedCostUsd: p.hasReported ? Number(p.reportedCost.toFixed(6)) : null,
        estimatedCostUsd: p.hasEstimated ? Number(p.estimatedCost.toFixed(6)) : null,
        usageAvailable: p.anyUsage,
        simulated: p.simulated,
      })),
      byAgent: Array.from(agentAgg.values()).map((a) => ({
        agentId: a.agentId,
        agentName: a.agentName,
        providerId: a.providerId,
        model: a.model,
        requests: a.requests,
        inputTokens: a.anyUsage ? a.inputTokens : null,
        outputTokens: a.anyUsage ? a.outputTokens : null,
        contextTokensEst: a.contextTokensEst,
        reportedCostUsd: a.hasReported ? Number(a.reportedCost.toFixed(6)) : null,
        estimatedCostUsd: a.hasEstimated ? Number(a.estimatedCost.toFixed(6)) : null,
        tokenBudget: a.tokenBudget,
        usageAvailable: a.anyUsage,
        simulated: a.simulated,
      })),
    };
  }

  // ---------------- Approvals ----------------

  insertApproval(req: Omit<ApprovalRequest, 'id' | 'createdAt' | 'resolvedAt'>): ApprovalRequest {
    const id = newId('appr');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO approval_requests (id, project_id, run_id, task_id, agent_id, category, title, detail, command_or_path, risk_level, status, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        id,
        req.projectId,
        req.runId,
        req.taskId,
        req.agentId,
        req.category,
        req.title,
        req.detail,
        req.commandOrPath,
        req.riskLevel,
        req.status,
        ts
      );
    return { ...req, id, createdAt: ts, resolvedAt: null };
  }

  resolveApproval(id: string, status: 'approved' | 'denied'): ApprovalRequest {
    const ts = nowIso();
    this.db.prepare('UPDATE approval_requests SET status = ?, resolved_at = ? WHERE id = ?').run(status, ts, id);
    const row = this.db.prepare('SELECT * FROM approval_requests WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`Approval request not found: ${id}`);
    return mapApproval(row);
  }

  listApprovals(projectId: string): ApprovalRequest[] {
    const rows = this.db
      .prepare('SELECT * FROM approval_requests WHERE project_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map(mapApproval);
  }

  // ---------------- Audit Logs ----------------

  insertAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry {
    const id = newId('aud');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, project_id, actor, action, target, decision, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, entry.projectId, entry.actor, entry.action, entry.target, entry.decision, entry.detail, ts);
    return { ...entry, id, createdAt: ts };
  }

  listAuditLogs(projectId?: string, limit = 150): AuditLogEntry[] {
    const rows = projectId
      ? (this.db
          .prepare('SELECT * FROM audit_logs WHERE project_id = ? OR project_id IS NULL ORDER BY created_at DESC LIMIT ?')
          .all(projectId, limit) as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      id: String(r.id),
      projectId: r.project_id ? String(r.project_id) : null,
      actor: String(r.actor),
      action: String(r.action),
      target: String(r.target),
      decision: String(r.decision) as AuditLogEntry['decision'],
      detail: String(r.detail),
      createdAt: String(r.created_at),
    }));
  }

  // ---------------- Task Cache ----------------

  getCachedTask(fingerprint: string): {
    taskId: string;
    fileHashes: Record<string, string>;
    outputSummary: string;
    handoff: StructuredHandoff | null;
  } | null {
    const row = this.db.prepare('SELECT * FROM task_cache WHERE fingerprint = ?').get(fingerprint) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      taskId: String(row.task_id),
      fileHashes: JSON.parse(String(row.file_hashes_json)) as Record<string, string>,
      outputSummary: String(row.output_summary),
      handoff: row.handoff_json ? (JSON.parse(String(row.handoff_json)) as StructuredHandoff) : null,
    };
  }

  setCachedTask(entry: {
    fingerprint: string;
    projectId: string;
    taskId: string;
    fileHashes: Record<string, string>;
    outputSummary: string;
    handoff: StructuredHandoff | null;
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO task_cache (fingerprint, project_id, task_id, file_hashes_json, output_summary, handoff_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.fingerprint,
        entry.projectId,
        entry.taskId,
        JSON.stringify(entry.fileHashes),
        entry.outputSummary,
        entry.handoff ? JSON.stringify(entry.handoff) : null,
        nowIso()
      );
  }

  // ---------------- File Locks ----------------

  acquireFileLock(lock: Omit<FileLockRecord, 'acquiredAt'>): { acquired: boolean; holder?: FileLockRecord } {
    const existing = this.db
      .prepare('SELECT * FROM file_locks WHERE project_id = ? AND file_path = ?')
      .get(lock.projectId, lock.filePath) as Record<string, unknown> | undefined;
    if (existing && String(existing.task_id) !== lock.taskId) {
      return {
        acquired: false,
        holder: {
          filePath: String(existing.file_path),
          projectId: String(existing.project_id),
          runId: String(existing.run_id),
          taskId: String(existing.task_id),
          agentId: String(existing.agent_id),
          acquiredAt: String(existing.acquired_at),
        },
      };
    }
    this.db
      .prepare(
        `INSERT OR REPLACE INTO file_locks (file_path, project_id, run_id, task_id, agent_id, acquired_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(lock.filePath, lock.projectId, lock.runId, lock.taskId, lock.agentId, nowIso());
    return { acquired: true };
  }

  releaseTaskLocks(taskId: string): void {
    this.db.prepare('DELETE FROM file_locks WHERE task_id = ?').run(taskId);
  }

  releaseRunLocks(runId: string): void {
    this.db.prepare('DELETE FROM file_locks WHERE run_id = ?').run(runId);
  }

  listFileLocks(projectId: string): FileLockRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM file_locks WHERE project_id = ? ORDER BY acquired_at ASC')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      filePath: String(r.file_path),
      projectId: String(r.project_id),
      runId: String(r.run_id),
      taskId: String(r.task_id),
      agentId: String(r.agent_id),
      acquiredAt: String(r.acquired_at),
    }));
  }

  // ---------------- Snapshots ----------------

  insertSnapshot(snap: {
    projectId: string;
    runId: string | null;
    label: string;
    gitRef: string | null;
    manifest: Record<string, { hash: string; content?: string }>;
  }): SnapshotRecord {
    const id = newId('snap');
    const ts = nowIso();
    const fileCount = Object.keys(snap.manifest).length;
    this.db
      .prepare(
        `INSERT INTO snapshots (id, project_id, run_id, label, git_ref, file_count, manifest_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, snap.projectId, snap.runId, snap.label, snap.gitRef, fileCount, JSON.stringify(snap.manifest), ts);
    return { id, projectId: snap.projectId, runId: snap.runId, label: snap.label, gitRef: snap.gitRef, fileCount, createdAt: ts };
  }

  listSnapshots(projectId: string): SnapshotRecord[] {
    const rows = this.db
      .prepare('SELECT id, project_id, run_id, label, git_ref, file_count, created_at FROM snapshots WHERE project_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      runId: r.run_id ? String(r.run_id) : null,
      label: String(r.label),
      gitRef: r.git_ref ? String(r.git_ref) : null,
      fileCount: Number(r.file_count),
      createdAt: String(r.created_at),
    }));
  }

  getSnapshotWithManifest(id: string): {
    record: SnapshotRecord;
    manifest: Record<string, { hash: string; content?: string }>;
  } | null {
    const r = this.db.prepare('SELECT * FROM snapshots WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      record: {
        id: String(r.id),
        projectId: String(r.project_id),
        runId: r.run_id ? String(r.run_id) : null,
        label: String(r.label),
        gitRef: r.git_ref ? String(r.git_ref) : null,
        fileCount: Number(r.file_count),
        createdAt: String(r.created_at),
      },
      manifest: JSON.parse(String(r.manifest_json)) as Record<string, { hash: string; content?: string }>,
    };
  }

  // ---------------- Encrypted Secrets ----------------

  getEncryptedSecret(providerId: string): {
    providerId: string;
    cipherB64: string | null;
    hint: string | null;
    baseUrl: string | null;
    encryptionBackend: string;
    updatedAt: string;
  } | null {
    const r = this.db.prepare('SELECT * FROM encrypted_secrets WHERE provider_id = ?').get(providerId) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      providerId: String(r.provider_id),
      cipherB64: r.cipher_b64 ? String(r.cipher_b64) : null,
      hint: r.hint ? String(r.hint) : null,
      baseUrl: r.base_url ? String(r.base_url) : null,
      encryptionBackend: String(r.encryption_backend),
      updatedAt: String(r.updated_at),
    };
  }

  upsertEncryptedSecret(entry: {
    providerId: string;
    cipherB64: string | null;
    hint: string | null;
    baseUrl: string | null;
    encryptionBackend: string;
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO encrypted_secrets (provider_id, cipher_b64, hint, base_url, encryption_backend, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(entry.providerId, entry.cipherB64, entry.hint, entry.baseUrl, entry.encryptionBackend, nowIso());
  }

  deleteEncryptedSecret(providerId: string): void {
    this.db.prepare('DELETE FROM encrypted_secrets WHERE provider_id = ?').run(providerId);
  }

  // ---------------- Helm 2.0 Persistence ----------------

  getIndexedSymbols(filePath: string, fileHash: string): IndexedSymbol[] | null {
    const r = this.db
      .prepare('SELECT symbols_json FROM context_index WHERE file_path = ? AND file_hash = ?')
      .get(filePath, fileHash) as { symbols_json: string } | undefined;
    return r ? (JSON.parse(r.symbols_json) as IndexedSymbol[]) : null;
  }

  saveIndexedSymbols(filePath: string, fileHash: string, symbols: IndexedSymbol[]): void {
    this.db
      .prepare('INSERT OR REPLACE INTO context_index (file_path, file_hash, symbols_json, updated_at) VALUES (?, ?, ?, ?)')
      .run(filePath, fileHash, JSON.stringify(symbols), nowIso());
  }

  deleteIndexedSymbols(filePath: string): void {
    this.db.prepare('DELETE FROM context_index WHERE file_path = ?').run(filePath);
  }

  saveContextPacket(projectId: string, packet: CompiledContextPacket): void {
    this.db
      .prepare('INSERT OR REPLACE INTO context_packets (id, project_id, packet_json, created_at) VALUES (?, ?, ?, ?)')
      .run(packet.id, projectId, JSON.stringify(packet), packet.createdAt);
  }

  getLatestContextPacket(projectId: string): CompiledContextPacket | null {
    const r = this.db
      .prepare('SELECT packet_json FROM context_packets WHERE project_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(projectId) as { packet_json: string } | undefined;
    return r ? (JSON.parse(r.packet_json) as CompiledContextPacket) : null;
  }

  insertReservation(res: BudgetReservation): void {
    this.db
      .prepare(
        `INSERT INTO budget_reservations (id, project_id, task_id, provider_id, reserved_tokens, reserved_usd,
         actual_tokens, actual_usd, token_source, cost_class, status, created_at, reconciled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        res.id, res.projectId, res.taskId, res.providerId, res.reservedTokens, res.reservedUsd,
        res.actualTokens, res.actualUsd, res.tokenSource, res.costClass, res.status, res.createdAt, res.reconciledAt
      );
  }

  updateReservation(res: BudgetReservation): void {
    this.db
      .prepare(
        `UPDATE budget_reservations SET actual_tokens = ?, actual_usd = ?, token_source = ?, cost_class = ?, status = ?, reconciled_at = ?
         WHERE id = ?`
      )
      .run(res.actualTokens, res.actualUsd, res.tokenSource, res.costClass, res.status, res.reconciledAt, res.id);
  }

  listReservations(projectId: string, limit = 40): BudgetReservation[] {
    const rows = this.db
      .prepare('SELECT * FROM budget_reservations WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      taskId: String(r.task_id),
      providerId: String(r.provider_id) as ProviderId,
      reservedTokens: Number(r.reserved_tokens),
      reservedUsd: r.reserved_usd === null ? null : Number(r.reserved_usd),
      actualTokens: r.actual_tokens === null ? null : Number(r.actual_tokens),
      actualUsd: r.actual_usd === null ? null : Number(r.actual_usd),
      tokenSource: String(r.token_source) as BudgetReservation['tokenSource'],
      costClass: String(r.cost_class) as BudgetReservation['costClass'],
      status: String(r.status) as BudgetReservation['status'],
      createdAt: String(r.created_at),
      reconciledAt: r.reconciled_at ? String(r.reconciled_at) : null,
    }));
  }

  getProjectTokenSpend(projectId: string): number {
    const r = this.db
      .prepare('SELECT COALESCE(SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)), 0) as total FROM usage_records WHERE project_id = ?')
      .get(projectId) as { total: number };
    return Number(r.total ?? 0);
  }

  getProviderTokenSpend(projectId: string, providerId: ProviderId): number {
    const r = this.db
      .prepare('SELECT COALESCE(SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)), 0) as total FROM usage_records WHERE project_id = ? AND provider_id = ?')
      .get(projectId, providerId) as { total: number };
    return Number(r.total ?? 0);
  }

  getProviderTokenLimit(providerId: ProviderId): number | null {
    const r = this.db.prepare('SELECT max_tokens FROM provider_limits WHERE provider_id = ?').get(providerId) as
      | { max_tokens: number }
      | undefined;
    return r ? Number(r.max_tokens) : null;
  }

  setProviderTokenLimit(providerId: ProviderId, maxTokens: number): void {
    if (maxTokens <= 0) {
      this.db.prepare('DELETE FROM provider_limits WHERE provider_id = ?').run(providerId);
      return;
    }
    this.db
      .prepare('INSERT OR REPLACE INTO provider_limits (provider_id, max_tokens) VALUES (?, ?)')
      .run(providerId, Math.round(maxTokens));
  }

  listProviderTokenLimits(): Record<string, number> {
    const rows = this.db.prepare('SELECT provider_id, max_tokens FROM provider_limits').all() as Array<{ provider_id: string; max_tokens: number }>;
    return Object.fromEntries(rows.map((r) => [r.provider_id, Number(r.max_tokens)]));
  }

  getRoutingStat(providerId: ProviderId, model: string, category: TaskCategory): RoutingStatRecord | null {
    const r = this.db
      .prepare('SELECT * FROM routing_stats WHERE provider_id = ? AND model = ? AND category = ?')
      .get(providerId, model, category) as Record<string, unknown> | undefined;
    return r ? mapRoutingStat(r) : null;
  }

  upsertRoutingStat(s: RoutingStatRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO routing_stats (provider_id, model, category, attempts, successes, test_passes, test_runs,
         user_accepted, user_rejected, reworks, avg_latency_ms, avg_tokens, avg_cost_usd, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        s.providerId, s.model, s.category, s.attempts, s.successes, s.testPasses, s.testRuns,
        s.userAccepted, s.userRejected, s.reworks, s.avgLatencyMs, s.avgTokens, s.avgCostUsd, s.updatedAt
      );
  }

  listRoutingStats(): RoutingStatRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM routing_stats ORDER BY attempts DESC, updated_at DESC LIMIT 60')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapRoutingStat);
  }

  upsertMemoryMeta(entryId: string, source: string, fileRefs: string[], fileHashes: Record<string, string>): void {
    this.db
      .prepare('INSERT OR REPLACE INTO memory_meta (entry_id, source, file_refs_json, file_hashes_json) VALUES (?, ?, ?, ?)')
      .run(entryId, source, JSON.stringify(fileRefs), JSON.stringify(fileHashes));
  }

  listMemoryMeta(projectId: string): Map<string, { source: string; fileRefs: string[]; fileHashes: Record<string, string> }> {
    const rows = this.db
      .prepare(
        `SELECT m.entry_id, m.source, m.file_refs_json, m.file_hashes_json
         FROM memory_meta m JOIN memory_entries e ON e.id = m.entry_id WHERE e.project_id = ?`
      )
      .all(projectId) as Array<Record<string, unknown>>;
    const map = new Map<string, { source: string; fileRefs: string[]; fileHashes: Record<string, string> }>();
    for (const r of rows) {
      map.set(String(r.entry_id), {
        source: String(r.source),
        fileRefs: JSON.parse(String(r.file_refs_json)) as string[],
        fileHashes: JSON.parse(String(r.file_hashes_json)) as Record<string, string>,
      });
    }
    return map;
  }

  insertBenchmarkRun(run: BenchmarkRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO benchmark_runs (id, project_id, task_title, category, simulated, metrics_json, delta_vs_naive_pct, delta_vs_direct_pct, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        run.id, run.projectId, run.taskTitle, run.category, run.simulated ? 1 : 0,
        JSON.stringify(run.metrics), run.deltaVsNaivePct, run.deltaVsDirectPct, run.createdAt
      );
  }

  listBenchmarkRuns(projectId: string, limit = 25): BenchmarkRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM benchmark_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      taskTitle: String(r.task_title),
      category: String(r.category) as TaskCategory,
      simulated: Boolean(r.simulated),
      metrics: JSON.parse(String(r.metrics_json)) as BenchmarkRunRecord['metrics'],
      deltaVsNaivePct: r.delta_vs_naive_pct === null ? null : Number(r.delta_vs_naive_pct),
      deltaVsDirectPct: r.delta_vs_direct_pct === null ? null : Number(r.delta_vs_direct_pct),
      createdAt: String(r.created_at),
    }));
  }

  reorderAgents(projectId: string, orderedIds: string[]): void {
    const stmt = this.db.prepare('UPDATE agents SET sort_order = ? WHERE id = ? AND project_id = ?');
    orderedIds.forEach((id, idx) => stmt.run(idx, id, projectId));
    this.touchProject(projectId);
  }

  // ---------------- Head AI Sessions & Messages ----------------

  createHeadSession(
    projectId: string,
    title = 'Main session',
    activeHeadAgentId: string | null = null
  ): HeadSessionRecord {
    const id = newId('hses');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO head_sessions (id, project_id, title, active_head_agent_id, provider_sessions_json, summary, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, '{}', '', 'active', ?, ?)`
      )
      .run(id, projectId, title, activeHeadAgentId, ts, ts);
    return this.getHeadSession(id)!;
  }

  getHeadSession(sessionId: string): HeadSessionRecord | null {
    const r = this.db.prepare('SELECT * FROM head_sessions WHERE id = ?').get(sessionId) as Record<string, unknown> | undefined;
    return r ? mapHeadSession(r) : null;
  }

  listHeadSessions(projectId: string, limit = 25): HeadSessionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM head_sessions WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map(mapHeadSession);
  }

  getOrCreateActiveHeadSession(projectId: string, defaultHeadAgentId: string | null = null): HeadSessionRecord {
    const existing = this.db
      .prepare("SELECT * FROM head_sessions WHERE project_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1")
      .get(projectId) as Record<string, unknown> | undefined;
    if (existing) return mapHeadSession(existing);
    return this.createHeadSession(projectId, 'Main session', defaultHeadAgentId);
  }

  updateHeadSession(
    sessionId: string,
    patch: Partial<Pick<HeadSessionRecord, 'title' | 'activeHeadAgentId' | 'providerSessionIds' | 'summary' | 'status'>>
  ): HeadSessionRecord {
    const current = this.getHeadSession(sessionId);
    if (!current) throw new Error(`Head session not found: ${sessionId}`);
    const next = { ...current, ...patch, updatedAt: nowIso() };
    this.db
      .prepare(
        `UPDATE head_sessions SET title = ?, active_head_agent_id = ?, provider_sessions_json = ?, summary = ?, status = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.title,
        next.activeHeadAgentId,
        JSON.stringify(next.providerSessionIds),
        next.summary,
        next.status,
        next.updatedAt,
        sessionId
      );
    return this.getHeadSession(sessionId)!;
  }

  insertHeadMessage(msg: Omit<HeadMessageRecord, 'id' | 'createdAt'> & { id?: string }): HeadMessageRecord {
    const id = msg.id ?? newId('hmsg');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO head_messages (
           id, session_id, project_id, role, agent_id, provider_id, model, content,
           delegations_json, verification_json, advisory_json, context_tokens_est,
           input_tokens, output_tokens, reported_cost_usd, estimated_cost_usd, simulated, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        msg.sessionId,
        msg.projectId,
        msg.role,
        msg.agentId,
        msg.providerId,
        msg.model,
        msg.content,
        JSON.stringify(msg.delegations),
        msg.verification ? JSON.stringify(msg.verification) : null,
        msg.advisory ? JSON.stringify(msg.advisory) : null,
        msg.contextTokensEst,
        msg.inputTokens,
        msg.outputTokens,
        msg.reportedCostUsd,
        msg.estimatedCostUsd,
        msg.simulated ? 1 : 0,
        ts
      );
    this.db.prepare('UPDATE head_sessions SET updated_at = ? WHERE id = ?').run(ts, msg.sessionId);
    const row = this.db.prepare('SELECT * FROM head_messages WHERE id = ?').get(id) as Record<string, unknown>;
    return mapHeadMessage(row);
  }

  listHeadMessages(sessionId: string, limit = 120): HeadMessageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM head_messages WHERE session_id = ? ORDER BY created_at ASC LIMIT ?')
      .all(sessionId, limit) as Array<Record<string, unknown>>;
    return rows.map(mapHeadMessage);
  }

  getHeadState(projectId: string): HeadStateSnapshot {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const agents = this.listAgents(projectId);
    const fallbackHead = agents.find((a) => a.enabled)?.id ?? null;
    const headAgentId =
      project.headAgentId && agents.some((a) => a.id === project.headAgentId)
        ? project.headAgentId
        : fallbackHead;
    const sessions = this.listHeadSessions(projectId);
    const activeSession = sessions.find((s) => s.status === 'active') ?? sessions[0] ?? null;
    const messages = activeSession ? this.listHeadMessages(activeSession.id) : [];
    const specialists = agents.filter((a) => a.id !== headAgentId);
    return {
      projectId,
      headAgentId,
      sessions,
      activeSession,
      messages,
      specialists,
    };
  }

  // ---------------- Activity Index ----------------

  insertActivityEvent(
    evt: Omit<ActivityEventRecord, 'id' | 'createdAt'> & { id?: string }
  ): ActivityEventRecord {
    const id = evt.id ?? newId('act');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO activity_events (id, project_id, kind, agent_id, task_id, path, file_hash, summary, data_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        evt.projectId,
        evt.kind,
        evt.agentId,
        evt.taskId,
        evt.path,
        evt.fileHash,
        evt.summary,
        evt.data ? JSON.stringify(evt.data) : null,
        ts
      );
    const row = this.db.prepare('SELECT * FROM activity_events WHERE id = ?').get(id) as Record<string, unknown>;
    return mapActivityEvent(row);
  }

  listActivityEvents(projectId: string, sinceIso?: string, limit = 80): ActivityEventRecord[] {
    if (sinceIso) {
      const rows = this.db
        .prepare('SELECT * FROM activity_events WHERE project_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT ?')
        .all(projectId, sinceIso, limit) as Array<Record<string, unknown>>;
      return rows.map(mapActivityEvent);
    }
    const rows = this.db
      .prepare('SELECT * FROM activity_events WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map(mapActivityEvent);
  }

  // ---------------- Shared Verified Evidence Cache ----------------

  upsertEvidenceEntry(entry: Omit<EvidenceCacheEntry, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): EvidenceCacheEntry {
    const existing = this.db
      .prepare('SELECT id, created_at FROM evidence_cache WHERE project_id = ? AND cache_key = ? LIMIT 1')
      .get(entry.projectId, entry.cacheKey) as { id: string; created_at: string } | undefined;
    const id = entry.id ?? existing?.id ?? newId('evd');
    const ts = nowIso();
    const createdAt = existing?.created_at ?? ts;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO evidence_cache (
           id, project_id, task_id, requirement_id, cache_key, file_hashes_json, artifact_hashes_json,
           verification_method, result, summary, limitations, invalidated, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.projectId,
        entry.taskId,
        entry.requirementId,
        entry.cacheKey,
        JSON.stringify(entry.fileHashes),
        JSON.stringify(entry.artifactHashes),
        entry.verificationMethod,
        entry.result,
        entry.summary,
        entry.limitations,
        entry.invalidated ? 1 : 0,
        createdAt,
        ts
      );
    const row = this.db.prepare('SELECT * FROM evidence_cache WHERE id = ?').get(id) as Record<string, unknown>;
    return mapEvidenceEntry(row);
  }

  findValidEvidenceByKey(projectId: string, cacheKey: string): EvidenceCacheEntry | null {
    const row = this.db
      .prepare('SELECT * FROM evidence_cache WHERE project_id = ? AND cache_key = ? AND invalidated = 0 ORDER BY updated_at DESC LIMIT 1')
      .get(projectId, cacheKey) as Record<string, unknown> | undefined;
    return row ? mapEvidenceEntry(row) : null;
  }

  listEvidenceEntries(projectId: string, limit = 40): EvidenceCacheEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence_cache WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map(mapEvidenceEntry);
  }

  invalidateEvidenceByFileHash(projectId: string, relativePath: string, newHash: string): number {
    const norm = relativePath.replace(/\\/g, '/');
    const rows = this.db
      .prepare('SELECT id, file_hashes_json, artifact_hashes_json FROM evidence_cache WHERE project_id = ? AND invalidated = 0')
      .all(projectId) as Array<{ id: string; file_hashes_json: string; artifact_hashes_json: string }>;
    let count = 0;
    const ts = nowIso();
    for (const r of rows) {
      const fh = JSON.parse(r.file_hashes_json || '{}') as Record<string, string>;
      const ah = JSON.parse(r.artifact_hashes_json || '{}') as Record<string, string>;
      const matchesFile = Object.prototype.hasOwnProperty.call(fh, norm) && fh[norm] !== newHash;
      const matchesArt = Object.prototype.hasOwnProperty.call(ah, norm) && ah[norm] !== newHash;
      if (matchesFile || matchesArt) {
        this.db.prepare('UPDATE evidence_cache SET invalidated = 1, updated_at = ? WHERE id = ?').run(ts, r.id);
        count += 1;
      }
    }
    return count;
  }

  // ---------------- Supervisor Reports & Chat ----------------

  insertSupervisorReport(report: Omit<SupervisorReport, 'id' | 'createdAt'> & { id?: string }): SupervisorReport {
    const id = report.id ?? newId('srep');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO supervisor_reports (
           id, project_id, trigger, mode, context_level, completed_tasks_json, relevant_changes_json,
           verification_summary, confirmed_problems_json, potential_problems_json, evidence_refs_json,
           recommended_actions_json, head_decisions_needed_json, observed_vs_inferred_note, status,
           supervisor_agent_id, provider_id, model, input_tokens, output_tokens, token_source,
           reported_cost_usd, estimated_cost_usd, simulated, sent_to_head, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        report.projectId,
        report.trigger,
        report.mode,
        report.contextLevel,
        JSON.stringify(report.completedTasks),
        JSON.stringify(report.relevantChanges),
        report.verificationSummary,
        JSON.stringify(report.confirmedProblems),
        JSON.stringify(report.potentialProblems),
        JSON.stringify(report.evidenceRefs),
        JSON.stringify(report.recommendedActions),
        JSON.stringify(report.headDecisionsNeeded),
        report.observedVsInferredNote,
        report.status,
        report.supervisorAgentId,
        report.providerId,
        report.model,
        report.inputTokens,
        report.outputTokens,
        report.tokenSource,
        report.reportedCostUsd,
        report.estimatedCostUsd,
        report.simulated ? 1 : 0,
        report.sentToHead ? 1 : 0,
        ts
      );
    const row = this.db.prepare('SELECT * FROM supervisor_reports WHERE id = ?').get(id) as Record<string, unknown>;
    return mapSupervisorReport(row);
  }

  getSupervisorReport(reportId: string): SupervisorReport | null {
    const row = this.db.prepare('SELECT * FROM supervisor_reports WHERE id = ?').get(reportId) as Record<string, unknown> | undefined;
    return row ? mapSupervisorReport(row) : null;
  }

  listSupervisorReports(projectId: string, limit = 30): SupervisorReport[] {
    const rows = this.db
      .prepare('SELECT * FROM supervisor_reports WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map(mapSupervisorReport);
  }

  markSupervisorReportSentToHead(reportId: string): void {
    this.db.prepare('UPDATE supervisor_reports SET sent_to_head = 1 WHERE id = ?').run(reportId);
  }

  insertSupervisorMessage(msg: Omit<SupervisorMessageRecord, 'id' | 'createdAt'> & { id?: string }): SupervisorMessageRecord {
    const id = msg.id ?? newId('smsg');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO supervisor_messages (
           id, project_id, role, agent_id, provider_id, model, content, context_level,
           evidence_refs_json, report_id, input_tokens, output_tokens, token_source,
           reported_cost_usd, estimated_cost_usd, simulated, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        msg.projectId,
        msg.role,
        msg.agentId,
        msg.providerId,
        msg.model,
        msg.content,
        msg.contextLevel,
        JSON.stringify(msg.evidenceRefs),
        msg.reportId,
        msg.inputTokens,
        msg.outputTokens,
        msg.tokenSource,
        msg.reportedCostUsd,
        msg.estimatedCostUsd,
        msg.simulated ? 1 : 0,
        ts
      );
    const row = this.db.prepare('SELECT * FROM supervisor_messages WHERE id = ?').get(id) as Record<string, unknown>;
    return mapSupervisorMessage(row);
  }

  listSupervisorMessages(projectId: string, limit = 120): SupervisorMessageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM supervisor_messages WHERE project_id = ? ORDER BY created_at ASC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map(mapSupervisorMessage);
  }

  // ---------------- Multimodal Artifact Index ----------------

  upsertArtifact(art: Omit<ArtifactRecord, 'id' | 'updatedAt'> & { id?: string }): ArtifactRecord {
    const existing = this.db
      .prepare('SELECT id FROM artifact_index WHERE project_id = ? AND relative_path = ?')
      .get(art.projectId, art.relativePath) as { id: string } | undefined;
    const id = art.id ?? existing?.id ?? newId('art');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO artifact_index (
           id, project_id, relative_path, kind, sha256, size_bytes, width, height, duplicate_of, keyframes_json, media_warning, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        art.projectId,
        art.relativePath,
        art.kind,
        art.sha256,
        art.sizeBytes,
        art.width,
        art.height,
        art.duplicateOf,
        JSON.stringify(art.keyframes),
        art.mediaWarning,
        ts
      );
    const row = this.db.prepare('SELECT * FROM artifact_index WHERE id = ?').get(id) as Record<string, unknown>;
    return mapArtifact(row);
  }

  listArtifacts(projectId: string): ArtifactRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM artifact_index WHERE project_id = ? ORDER BY kind ASC, relative_path ASC')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map(mapArtifact);
  }

  pruneMissingArtifacts(projectId: string, livePaths: Set<string>): void {
    const rows = this.db
      .prepare('SELECT id, relative_path FROM artifact_index WHERE project_id = ?')
      .all(projectId) as Array<{ id: string; relative_path: string }>;
    for (const r of rows) {
      if (!livePaths.has(r.relative_path)) {
        this.db.prepare('DELETE FROM artifact_index WHERE id = ?').run(r.id);
      }
    }
  }

  // ---------------- Supervisor A/B/C Comparisons ----------------

  insertSupervisorComparison(rec: Omit<SupervisorComparisonRecord, 'id' | 'createdAt'> & { id?: string }): SupervisorComparisonRecord {
    const id = rec.id ?? newId('scomp');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO supervisor_comparisons (id, project_id, task_title, simulated, results_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, rec.projectId, rec.taskTitle, rec.simulated ? 1 : 0, JSON.stringify(rec.results), ts);
    return { id, ...rec, createdAt: ts };
  }

  listSupervisorComparisons(projectId: string, limit = 15): SupervisorComparisonRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM supervisor_comparisons WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      taskTitle: String(r.task_title),
      simulated: Boolean(r.simulated),
      results: JSON.parse(String(r.results_json || '[]')) as SupervisorComparisonStrategy[],
      createdAt: String(r.created_at),
    }));
  }

  // ---------------- Native Sessions & Persistent Task Queue (Zero AI Calls) ----------------

  upsertNativeSession(input: {
    sessionId?: string;
    appId: string;
    displayName: string;
    capabilities: string[];
    workspacePath: string;
    executionTrigger: NativeExecutionTrigger;
    status?: NativeAgentSession['status'];
  }): NativeAgentSession {
    const id = input.sessionId?.trim() || `nses_${input.appId.toLowerCase().replace(/[^a-z0-9_-]/g, '')}_${crypto.randomBytes(3).toString('hex')}`;
    const existing = this.db.prepare('SELECT registered_at FROM native_sessions WHERE session_id = ?').get(id) as { registered_at: string } | undefined;
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO native_sessions (
           session_id, app_id, display_name, capabilities_json, workspace_path, execution_trigger, status, last_heartbeat_at, registered_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.appId.toLowerCase().trim(),
        input.displayName.trim() || input.appId,
        JSON.stringify(input.capabilities),
        input.workspacePath,
        input.executionTrigger,
        input.status ?? 'online',
        ts,
        existing?.registered_at ?? ts
      );
    const row = this.db.prepare('SELECT * FROM native_sessions WHERE session_id = ?').get(id) as Record<string, unknown>;
    return mapNativeSession(row);
  }

  listNativeSessions(appId?: string): NativeAgentSession[] {
    const rows = (
      appId
        ? this.db.prepare('SELECT * FROM native_sessions WHERE app_id = ? ORDER BY last_heartbeat_at DESC').all(appId.toLowerCase())
        : this.db.prepare('SELECT * FROM native_sessions ORDER BY last_heartbeat_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map(mapNativeSession);
  }

  enqueueNativeTask(input: {
    projectId: string;
    fromAgent: string;
    toAgent: string;
    role?: string;
    objective: string;
    contextDigest?: string;
    files?: string[];
    allowWrite?: boolean;
    allowedFiles?: string[];
  }): NativeQueueTask {
    this.availability.require(input.projectId,input.toAgent);
    const id = newId('ntask');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO native_tasks (
           id, project_id, from_agent, to_agent, role, objective, context_digest, files_json,
           allow_write, allowed_files_json, status, progress_note, assigned_session_id,
           result_summary, changed_files_json, diff_summary, verification_evidence,
           supervisor_report_id, error, created_at, updated_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', NULL, '', '[]', '', '', NULL, NULL, ?, ?, NULL)`
      )
      .run(
        id,
        input.projectId,
        input.fromAgent.toLowerCase().trim(),
        input.toAgent.toLowerCase().trim(),
        input.role ?? 'developer',
        input.objective.trim(),
        input.contextDigest ?? '',
        JSON.stringify(input.files ?? []),
        input.allowWrite ? 1 : 0,
        JSON.stringify(input.allowedFiles ?? []),
        ts,
        ts
      );
    return this.getNativeTask(id)!;
  }

  getNativeTask(taskId: string): NativeQueueTask | null {
    const row = this.db.prepare('SELECT * FROM native_tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
    return row ? mapNativeTask(row) : null;
  }

  listNativeTasks(filter?: {
    projectId?: string;
    toAgent?: string;
    status?: NativeQueueTaskStatus;
    limit?: number;
  }): NativeQueueTask[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (filter?.projectId) {
      clauses.push('project_id = ?');
      params.push(filter.projectId);
    }
    if (filter?.toAgent) {
      clauses.push('to_agent = ?');
      params.push(filter.toAgent.toLowerCase().trim());
    }
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = filter?.limit ?? 40;
    const rows = this.db
      .prepare(`SELECT * FROM native_tasks ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;
    return rows.map(mapNativeTask);
  }

  acceptNativeTask(taskId: string, sessionId: string): NativeQueueTask {
    const current = this.getNativeTask(taskId);
    if (!current) throw new Error(`Native task not found: ${taskId}`);
    if (current.status === 'cancelled') throw new Error('Native task cancelled.');
    this.availability.require(current.projectId,current.toAgent);
    if (current.status !== 'pending' && current.status !== 'accepted') {
      throw new Error(`Cannot accept task in status "${current.status}"`);
    }
    const ts = nowIso();
    this.db
      .prepare("UPDATE native_tasks SET status = 'accepted', assigned_session_id = ?, updated_at = ? WHERE id = ?")
      .run(sessionId, ts, taskId);
    return this.getNativeTask(taskId)!;
  }

  /**
   * Atomically claims the oldest pending task for `toAgent` inside an IMMEDIATE SQLite
   * transaction so two concurrent workers can never receive the same task twice.
   */
  claimNextPendingNativeTask(
    toAgent: string,
    sessionId: string,
    excludeTaskIds: string[] = [],
    projectId?: string
  ): NativeQueueTask | null {
    const target = toAgent.toLowerCase().trim();
    const excludeSet = new Set(excludeTaskIds.filter(Boolean));
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const rows = (
        projectId
          ? this.db
              .prepare(
                "SELECT * FROM native_tasks WHERE to_agent = ? AND project_id = ? AND status = 'pending' ORDER BY created_at ASC LIMIT 20"
              )
              .all(target, projectId)
          : this.db
              .prepare("SELECT * FROM native_tasks WHERE to_agent = ? AND status = 'pending' ORDER BY created_at ASC LIMIT 20")
              .all(target)
      ) as Array<Record<string, unknown>>;

      const picked = rows.find((r) => !excludeSet.has(String(r.id)) && !this.availability.blocked(String(r.project_id),target));
      if (!picked) {
        this.db.exec('COMMIT;');
        return null;
      }
      const taskId = String(picked.id);
      const ts = nowIso();
      this.db
        .prepare("UPDATE native_tasks SET status = 'accepted', assigned_session_id = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
        .run(sessionId, ts, taskId);
      const updated = this.db.prepare('SELECT * FROM native_tasks WHERE id = ?').get(taskId) as Record<string, unknown>;
      this.db.exec('COMMIT;');
      return mapNativeTask(updated);
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure.
      }
      throw err;
    }
  }

  updateNativeTaskProgress(taskId: string, note: string): NativeQueueTask {
    const current = this.getNativeTask(taskId);
    if (!current) throw new Error(`Native task not found: ${taskId}`);
    if (current.status === 'cancelled') throw new Error('Native task cancelled.');
    this.availability.require(current.projectId,current.toAgent);
    const ts = nowIso();
    this.db
      .prepare("UPDATE native_tasks SET status = 'in_progress', progress_note = ?, updated_at = ? WHERE id = ?")
      .run(note.slice(0, 600), ts, taskId);
    return this.getNativeTask(taskId)!;
  }

  completeNativeTask(
    taskId: string,
    payload: {
      status?: 'completed' | 'failed' | 'cancelled';
      resultSummary: string;
      changedFiles?: string[];
      diffSummary?: string;
      verificationEvidence?: string;
      supervisorReportId?: string | null;
      error?: string | null;
    }
  ): NativeQueueTask {
    const current = this.getNativeTask(taskId);
    if (!current) throw new Error(`Native task not found: ${taskId}`);
    if (current.status === 'cancelled') throw new Error('Native task cancelled.');
    this.availability.require(current.projectId,current.toAgent);
    const ts = nowIso();
    const status = payload.status ?? 'completed';
    this.db
      .prepare(
        `UPDATE native_tasks SET
           status = ?, result_summary = ?, changed_files_json = ?, diff_summary = ?,
           verification_evidence = ?, supervisor_report_id = COALESCE(?, supervisor_report_id),
           error = ?, updated_at = ?, completed_at = ?
         WHERE id = ?`
      )
      .run(
        status,
        payload.resultSummary,
        JSON.stringify(payload.changedFiles ?? []),
        payload.diffSummary ?? '',
        payload.verificationEvidence ?? '',
        payload.supervisorReportId ?? null,
        payload.error ?? null,
        ts,
        ts,
        taskId
      );
    return this.getNativeTask(taskId)!;
  }
}

function mapNativeSession(r: Record<string, unknown>): NativeAgentSession {
  return {
    sessionId: String(r.session_id),
    appId: String(r.app_id),
    displayName: String(r.display_name),
    capabilities: JSON.parse(String(r.capabilities_json || '[]')) as string[],
    workspacePath: String(r.workspace_path ?? ''),
    executionTrigger: String(r.execution_trigger ?? 'agent_initiated_inbox') as NativeExecutionTrigger,
    status: String(r.status ?? 'online') as NativeAgentSession['status'],
    lastHeartbeatAt: String(r.last_heartbeat_at),
    registeredAt: String(r.registered_at),
  };
}

function mapNativeTask(r: Record<string, unknown>): NativeQueueTask {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    fromAgent: String(r.from_agent),
    toAgent: String(r.to_agent),
    role: String(r.role),
    objective: String(r.objective),
    contextDigest: String(r.context_digest ?? ''),
    files: JSON.parse(String(r.files_json || '[]')) as string[],
    allowWrite: Boolean(r.allow_write),
    allowedFiles: JSON.parse(String(r.allowed_files_json || '[]')) as string[],
    status: String(r.status) as NativeQueueTaskStatus,
    progressNote: String(r.progress_note ?? ''),
    assignedSessionId: r.assigned_session_id ? String(r.assigned_session_id) : null,
    resultSummary: String(r.result_summary ?? ''),
    changedFiles: JSON.parse(String(r.changed_files_json || '[]')) as string[],
    diffSummary: String(r.diff_summary ?? ''),
    verificationEvidence: String(r.verification_evidence ?? ''),
    supervisorReportId: r.supervisor_report_id ? String(r.supervisor_report_id) : null,
    error: r.error ? String(r.error) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}

function mapHeadSession(r: Record<string, unknown>): HeadSessionRecord {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    title: String(r.title),
    activeHeadAgentId: r.active_head_agent_id ? String(r.active_head_agent_id) : null,
    providerSessionIds: JSON.parse(String(r.provider_sessions_json || '{}')) as Record<string, string>,
    summary: String(r.summary ?? ''),
    status: String(r.status) as HeadSessionRecord['status'],
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapHeadMessage(r: Record<string, unknown>): HeadMessageRecord {
  return {
    id: String(r.id),
    sessionId: String(r.session_id),
    projectId: String(r.project_id),
    role: String(r.role) as HeadMessageRole,
    agentId: r.agent_id ? String(r.agent_id) : null,
    providerId: r.provider_id ? (String(r.provider_id) as ProviderId) : null,
    model: r.model ? String(r.model) : null,
    content: String(r.content),
    delegations: JSON.parse(String(r.delegations_json || '[]')) as HeadDelegationTrace[],
    verification: r.verification_json ? (JSON.parse(String(r.verification_json)) as VerificationReport) : null,
    advisory: r.advisory_json ? (JSON.parse(String(r.advisory_json)) as DelegationDecision) : null,
    contextTokensEst: Number(r.context_tokens_est ?? 0),
    inputTokens: r.input_tokens === null ? null : Number(r.input_tokens),
    outputTokens: r.output_tokens === null ? null : Number(r.output_tokens),
    reportedCostUsd: r.reported_cost_usd === null ? null : Number(r.reported_cost_usd),
    estimatedCostUsd: r.estimated_cost_usd === null ? null : Number(r.estimated_cost_usd),
    simulated: Boolean(r.simulated),
    createdAt: String(r.created_at),
  };
}

// ---------------- Supervisor & Evidence Mappers ----------------

function mapActivityEvent(r: Record<string, unknown>): ActivityEventRecord {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    kind: String(r.kind) as ActivityEventKind,
    agentId: r.agent_id ? String(r.agent_id) : null,
    taskId: r.task_id ? String(r.task_id) : null,
    path: r.path ? String(r.path) : null,
    fileHash: r.file_hash ? String(r.file_hash) : null,
    summary: String(r.summary),
    data: r.data_json ? (JSON.parse(String(r.data_json)) as Record<string, unknown>) : null,
    createdAt: String(r.created_at),
  };
}

function mapEvidenceEntry(r: Record<string, unknown>): EvidenceCacheEntry {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    taskId: String(r.task_id),
    requirementId: String(r.requirement_id),
    cacheKey: String(r.cache_key),
    fileHashes: JSON.parse(String(r.file_hashes_json || '{}')) as Record<string, string>,
    artifactHashes: JSON.parse(String(r.artifact_hashes_json || '{}')) as Record<string, string>,
    verificationMethod: String(r.verification_method),
    result: String(r.result) as EvidenceCacheEntry['result'],
    summary: String(r.summary),
    limitations: String(r.limitations ?? ''),
    invalidated: Boolean(r.invalidated),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapSupervisorReport(r: Record<string, unknown>): SupervisorReport {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    trigger: String(r.trigger) as SupervisorReport['trigger'],
    mode: String(r.mode) as SupervisorMode,
    contextLevel: Number(r.context_level ?? 2) as ContextLevel,
    completedTasks: JSON.parse(String(r.completed_tasks_json || '[]')) as string[],
    relevantChanges: JSON.parse(String(r.relevant_changes_json || '[]')) as string[],
    verificationSummary: String(r.verification_summary ?? ''),
    confirmedProblems: JSON.parse(String(r.confirmed_problems_json || '[]')) as string[],
    potentialProblems: JSON.parse(String(r.potential_problems_json || '[]')) as string[],
    evidenceRefs: JSON.parse(String(r.evidence_refs_json || '[]')) as EvidenceRef[],
    recommendedActions: JSON.parse(String(r.recommended_actions_json || '[]')) as string[],
    headDecisionsNeeded: JSON.parse(String(r.head_decisions_needed_json || '[]')) as string[],
    observedVsInferredNote: String(r.observed_vs_inferred_note ?? ''),
    status: String(r.status) as SupervisorReport['status'],
    supervisorAgentId: r.supervisor_agent_id ? String(r.supervisor_agent_id) : null,
    providerId: r.provider_id ? (String(r.provider_id) as ProviderId) : null,
    model: r.model ? String(r.model) : null,
    inputTokens: r.input_tokens === null ? null : Number(r.input_tokens),
    outputTokens: r.output_tokens === null ? null : Number(r.output_tokens),
    tokenSource: String(r.token_source ?? 'unavailable') as TokenTelemetrySource,
    reportedCostUsd: r.reported_cost_usd === null ? null : Number(r.reported_cost_usd),
    estimatedCostUsd: r.estimated_cost_usd === null ? null : Number(r.estimated_cost_usd),
    simulated: Boolean(r.simulated),
    sentToHead: Boolean(r.sent_to_head),
    createdAt: String(r.created_at),
  };
}

function mapSupervisorMessage(r: Record<string, unknown>): SupervisorMessageRecord {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    role: String(r.role) as SupervisorMessageRecord['role'],
    agentId: r.agent_id ? String(r.agent_id) : null,
    providerId: r.provider_id ? (String(r.provider_id) as ProviderId) : null,
    model: r.model ? String(r.model) : null,
    content: String(r.content),
    contextLevel: Number(r.context_level ?? 2) as ContextLevel,
    evidenceRefs: JSON.parse(String(r.evidence_refs_json || '[]')) as EvidenceRef[],
    reportId: r.report_id ? String(r.report_id) : null,
    inputTokens: r.input_tokens === null ? null : Number(r.input_tokens),
    outputTokens: r.output_tokens === null ? null : Number(r.output_tokens),
    tokenSource: String(r.token_source ?? 'unavailable') as TokenTelemetrySource,
    reportedCostUsd: r.reported_cost_usd === null ? null : Number(r.reported_cost_usd),
    estimatedCostUsd: r.estimated_cost_usd === null ? null : Number(r.estimated_cost_usd),
    simulated: Boolean(r.simulated),
    createdAt: String(r.created_at),
  };
}

function mapArtifact(r: Record<string, unknown>): ArtifactRecord {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    relativePath: String(r.relative_path),
    kind: String(r.kind) as ArtifactRecord['kind'],
    sha256: String(r.sha256),
    sizeBytes: Number(r.size_bytes),
    width: r.width === null ? null : Number(r.width),
    height: r.height === null ? null : Number(r.height),
    duplicateOf: r.duplicate_of ? String(r.duplicate_of) : null,
    keyframes: JSON.parse(String(r.keyframes_json || '[]')) as ArtifactKeyframe[],
    mediaWarning: r.media_warning ? String(r.media_warning) : null,
    updatedAt: String(r.updated_at),
  };
}

function mapRoutingStat(r: Record<string, unknown>): RoutingStatRecord {
  return {
    providerId: String(r.provider_id) as ProviderId,
    model: String(r.model),
    category: String(r.category) as TaskCategory,
    attempts: Number(r.attempts),
    successes: Number(r.successes),
    testPasses: Number(r.test_passes),
    testRuns: Number(r.test_runs),
    userAccepted: Number(r.user_accepted),
    userRejected: Number(r.user_rejected),
    reworks: Number(r.reworks),
    avgLatencyMs: Number(r.avg_latency_ms),
    avgTokens: r.avg_tokens === null ? null : Number(r.avg_tokens),
    avgCostUsd: r.avg_cost_usd === null ? null : Number(r.avg_cost_usd),
    updatedAt: String(r.updated_at),
  };
}

function mapProject(r: Record<string, unknown>): ProjectRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    workspacePath: String(r.workspace_path),
    operationMode: String(r.operation_mode) as ProjectRecord['operationMode'],
    defaultWorkflowMode: String(r.default_workflow_mode) as ProjectRecord['defaultWorkflowMode'],
    headAgentId: r.head_agent_id ? String(r.head_agent_id) : null,
    supervisorAgentId: r.supervisor_agent_id ? String(r.supervisor_agent_id) : null,
    supervisorMode: (r.supervisor_mode ? String(r.supervisor_mode) : 'exception_only') as SupervisorMode,
    maxDelegationRounds: Number(r.max_delegation_rounds ?? 5),
    maxSupervisorRounds: Number(r.max_supervisor_rounds ?? 2),
    budgetTokens: Number(r.budget_tokens),
    relayOnly: Boolean(r.relay_only),
    budgetUsd: Number(r.budget_usd),
    testCommand: String(r.test_command ?? ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapAgent(r: Record<string, unknown>): AgentConfig {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    name: String(r.name),
    providerId: String(r.provider_id) as AgentConfig['providerId'],
    model: String(r.model),
    role: String(r.role) as AgentConfig['role'],
    customRoleLabel: r.custom_role_label ? String(r.custom_role_label) : undefined,
    instructions: String(r.instructions),
    reasoningLevel: String(r.reasoning_level) as AgentConfig['reasoningLevel'],
    tokenBudget: Number(r.token_budget),
    maxOutputTokens: Number(r.max_output_tokens),
    permissions: JSON.parse(String(r.permissions_json)) as AgentConfig['permissions'],
    tools: JSON.parse(String(r.tools_json)) as string[],
    enabled: Boolean(r.enabled),
    sortOrder: Number(r.sort_order),
    accentColor: String(r.accent_color),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapRun(r: Record<string, unknown>): WorkflowRunRecord {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    objective: String(r.objective),
    mode: String(r.mode) as WorkflowRunRecord['mode'],
    operationMode: String(r.operation_mode) as WorkflowRunRecord['operationMode'],
    status: String(r.status) as WorkflowRunRecord['status'],
    acceptanceCriteria: JSON.parse(String(r.acceptance_criteria_json)),
    maxIterations: Number(r.max_iterations),
    maxCommRounds: Number(r.max_comm_rounds),
    timeoutMs: Number(r.timeout_ms),
    iterationCount: Number(r.iteration_count),
    commRoundCount: Number(r.comm_round_count),
    baselineEstimatedTokens: Number(r.baseline_estimated_tokens),
    actualContextTokensEst: Number(r.actual_context_tokens_est),
    gitSnapshotRef: r.git_snapshot_ref ? String(r.git_snapshot_ref) : null,
    summary: r.summary ? String(r.summary) : null,
    error: r.error ? String(r.error) : null,
    startedAt: String(r.started_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}

function mapTask(r: Record<string, unknown>): TaskRecord {
  return {
    id: String(r.id),
    runId: String(r.run_id),
    projectId: String(r.project_id),
    title: String(r.title),
    description: String(r.description),
    agentId: String(r.agent_id),
    dependsOn: JSON.parse(String(r.depends_on_json)) as string[],
    status: String(r.status) as TaskRecord['status'],
    priority: Number(r.priority),
    attempts: Number(r.attempts),
    maxRetries: Number(r.max_retries),
    targetFiles: JSON.parse(String(r.target_files_json)) as string[],
    outputSummary: String(r.output_summary ?? ''),
    streamText: String(r.stream_text ?? ''),
    handoff: r.handoff_json ? (JSON.parse(String(r.handoff_json)) as StructuredHandoff) : null,
    fingerprint: r.fingerprint ? String(r.fingerprint) : null,
    reusedFromTaskId: r.reused_from_task_id ? String(r.reused_from_task_id) : null,
    testResult: r.test_result_json ? (JSON.parse(String(r.test_result_json)) as TaskTestResult) : null,
    sessionId: r.session_id ? String(r.session_id) : null,
    worktreePath: r.worktree_path ? String(r.worktree_path) : null,
    branchName: r.branch_name ? String(r.branch_name) : null,
    error: r.error ? String(r.error) : null,
    createdAt: String(r.created_at),
    startedAt: r.started_at ? String(r.started_at) : null,
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}

function mapApproval(r: Record<string, unknown>): ApprovalRequest {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    runId: String(r.run_id),
    taskId: String(r.task_id),
    agentId: String(r.agent_id),
    category: String(r.category) as ApprovalRequest['category'],
    title: String(r.title),
    detail: String(r.detail),
    commandOrPath: String(r.command_or_path),
    riskLevel: String(r.risk_level) as ApprovalRequest['riskLevel'],
    status: String(r.status) as ApprovalRequest['status'],
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  };
}
