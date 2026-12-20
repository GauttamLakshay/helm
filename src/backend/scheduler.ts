import type { TaskRecord } from '../shared/types';

/**
 * Dependency-aware task DAG validator and scheduler.
 * Pure functions so scheduling behavior is 100% deterministic and unit-testable.
 */
export function validateTaskDag(tasks: Array<{ id: string; dependsOn: string[] }>): { valid: boolean; error?: string } {
  const ids = new Set(tasks.map((t) => t.id));
  for (const t of tasks) {
    for (const dep of t.dependsOn) {
      if (!ids.has(dep)) {
        return { valid: false, error: `Task "${t.id}" depends on unknown task "${dep}".` };
      }
      if (dep === t.id) {
        return { valid: false, error: `Task "${t.id}" cannot depend on itself.` };
      }
    }
  }

  // Kahn's algorithm cycle detection.
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    inDegree.set(t.id, t.dependsOn.length);
    for (const dep of t.dependsOn) {
      const list = children.get(dep) ?? [];
      list.push(t.id);
      children.set(dep, list);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  let visited = 0;
  while (queue.length > 0) {
    const id = queue.shift()!;
    visited += 1;
    for (const child of children.get(id) ?? []) {
      const next = (inDegree.get(child) ?? 0) - 1;
      inDegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }

  if (visited !== tasks.length) {
    return { valid: false, error: 'Task dependency graph contains a cycle.' };
  }
  return { valid: true };
}

export function getReadyTasks(tasks: TaskRecord[], maxConcurrent: number): TaskRecord[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const runningCount = tasks.filter((t) => t.status === 'running' || t.status === 'awaiting_approval').length;
  const slots = Math.max(0, maxConcurrent - runningCount);
  if (slots === 0) return [];

  const ready = tasks.filter((t) => {
    if (t.status !== 'pending') return false;
    return t.dependsOn.every((depId) => byId.get(depId)?.status === 'completed');
  });

  return ready
    .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt))
    .slice(0, slots);
}

export function getBlockedByFailure(tasks: TaskRecord[]): TaskRecord[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return tasks.filter((t) => {
    if (t.status !== 'pending') return false;
    return t.dependsOn.some((depId) => {
      const depStatus = byId.get(depId)?.status;
      return depStatus === 'failed' || depStatus === 'cancelled';
    });
  });
}

export function isRunSettled(tasks: TaskRecord[]): boolean {
  return tasks.every(
    (t) => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled'
  );
}
