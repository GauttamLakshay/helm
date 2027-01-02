import fs from 'node:fs';
import path from 'node:path';
import type { VerificationCheck, VerificationReport } from '../shared/types';
import { SecurityGuard } from './security';
import { WorkspaceManager } from './workspace';

/**
 * Evidence-Based Completion verifier.
 * Runs deterministic local checks (compile, lint, tests, git diff check) so Helm
 * stops calling additional AI reviewers once measurable criteria are actually satisfied.
 */
export class EvidenceVerifier {
  constructor(
    private readonly workspace: WorkspaceManager,
    private readonly security: SecurityGuard
  ) {}

  async verifyProject(params: {
    projectId: string;
    runId: string | null;
    workspacePath: string;
    configuredTestCommand?: string;
    acceptanceCriteria?: string[];
    signal?: AbortSignal;
  }): Promise<VerificationReport> {
    const checks: VerificationCheck[] = [];
    const pkgPath = path.join(params.workspacePath, 'package.json');
    let scripts: Record<string, string> = {};

    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
        scripts = pkg.scripts ?? {};
      } catch {
        scripts = {};
      }
    }

    const runIfSafe = async (kind: VerificationCheck['kind'], cmd: string) => {
      const risk = this.security.assessCommand(cmd);
      if (risk.requiresApproval) {
        checks.push({
          kind,
          commandOrTarget: cmd,
          passed: false,
          skipped: true,
          summary: `Skipped risky command (${risk.reasons.join(', ')})`,
          durationMs: 0,
        });
        return;
      }
      const res = await this.workspace.runCommand(params.workspacePath, cmd, 90_000, params.signal);
      checks.push({
        kind,
        commandOrTarget: cmd,
        passed: res.passed,
        summary: res.summary,
        outputTail: res.outputTail,
        durationMs: res.durationMs,
      });
    };

    // 1. Typecheck / compilation
    if (scripts.typecheck) {
      await runIfSafe('compile', 'npm run typecheck');
    } else if (fs.existsSync(path.join(params.workspacePath, 'tsconfig.json'))) {
      await runIfSafe('compile', 'npx tsc --noEmit');
    }

    // 2. Lint (if configured)
    if (scripts.lint) {
      await runIfSafe('lint', 'npm run lint');
    }

    // 3. Unit / integration tests
    const testCmd = params.configuredTestCommand?.trim() || (scripts.test && !scripts.test.includes('no test specified') ? 'npm test' : '');
    if (testCmd) {
      await runIfSafe('unit_test', testCmd);
    }

    // 4. Git diff sanity check (conflicts, untracked secrets)
    const git = await this.workspace.getGitStatus(params.workspacePath);
    const hasConflicts = git.conflicts.length > 0;
    const exposedSensitive = git.changedFiles.filter((f) => this.security.isSensitivePath(f.path)).map((f) => f.path);
    checks.push({
      kind: 'diff_check',
      commandOrTarget: git.isGitRepo ? 'git status' : 'workspace scan',
      passed: !hasConflicts && exposedSensitive.length === 0,
      summary: hasConflicts
        ? `Merge conflicts in ${git.conflicts.join(', ')}`
        : exposedSensitive.length > 0
          ? `Sensitive files modified: ${exposedSensitive.join(', ')}`
          : git.isGitRepo
            ? `Clean (${git.changedFiles.length} changed file(s), 0 conflicts, 0 sensitive files)`
            : 'Non-git workspace (no conflicts detected)',
      durationMs: 0,
    });

    if (!checks.some(check=>check.kind==='unit_test')) {
      checks.push({kind:'unit_test',commandOrTarget:'Project tests',passed:false,skipped:true,
        summary:'No test command configured.',durationMs:0});
    }

    // A clean Git status cannot verify a free-form acceptance criterion.
    for (const c of params.acceptanceCriteria ?? []) {
      checks.push({
        kind: 'criterion',
        commandOrTarget: c,
        passed: false, skipped:true,
        summary: 'Needs direct verification against the requested behavior.',
        durationMs: 0,
      });
    }

    const allPassed = checks.length > 0 && checks.every((c) => c.passed && !c.skipped);
    return {
      projectId: params.projectId,
      runId: params.runId,
      allPassed,
      checks,
      executedAt: new Date().toISOString(),
    };
  }
}
