import { describe, expect, it } from 'vitest';
import { getBlockedByFailure, getReadyTasks, isRunSettled, validateTaskDag } from '../src/backend/scheduler';
import type { TaskRecord } from '../src/shared/types';

function makeTask(id: string, dependsOn: string[], status: TaskRecord['status'], priority = 0): TaskRecord {
  return {
    id,
    runId: 'r1',
    projectId: 'p1',
    title: id,
    description: id,
    agentId: 'a1',
    dependsOn,
    status,
    priority,
    attempts: 0,
    maxRetries: 1,
    targetFiles: [],
    outputSummary: '',
    streamText: '',
    handoff: null,
    fingerprint: null,
    reusedFromTaskId: null,
    testResult: null,
    sessionId: null,
    worktreePath: null,
    branchName: null,
    error: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: null,
    completedAt: null,
  };
}

describe('TaskScheduler DAG', () => {
  it('detects cycles, self-dependencies, and missing dependency IDs', () => {
    expect(validateTaskDag([{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }]).valid).toBe(false);
    expect(validateTaskDag([{ id: 'a', dependsOn: ['a'] }]).valid).toBe(false);
    expect(validateTaskDag([{ id: 'a', dependsOn: ['missing'] }]).valid).toBe(false);
    expect(validateTaskDag([{ id: 'a', dependsOn: [] }, { id: 'b', dependsOn: ['a'] }]).valid).toBe(true);
  });

  it('returns ready tasks respecting dependencies, concurrency slots, and priority', () => {
    const tasks = [
      makeTask('t1', [], 'completed'),
      makeTask('t2', ['t1'], 'pending', 1),
      makeTask('t3', ['t1'], 'pending', 10),
      makeTask('t4', ['t2'], 'pending', 5),
    ];
    expect(getReadyTasks(tasks, 1).map((t) => t.id)).toEqual(['t3']);
    expect(getReadyTasks(tasks, 3).map((t) => t.id)).toEqual(['t3', 't2']);
  });

  it('identifies downstream tasks blocked by failed dependencies and settled runs', () => {
    const tasks = [
      makeTask('t1', [], 'failed'),
      makeTask('t2', ['t1'], 'pending'),
    ];
    expect(getBlockedByFailure(tasks).map((t) => t.id)).toEqual(['t2']);
    expect(isRunSettled(tasks)).toBe(false);
    expect(isRunSettled([makeTask('t1', [], 'completed'), makeTask('t2', ['t1'], 'cancelled')])).toBe(true);
  });
});
