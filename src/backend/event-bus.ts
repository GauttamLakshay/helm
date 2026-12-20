import type { TimelineEvent } from '../shared/types';

type EventListener = (event: TimelineEvent) => void;
type StateListener = (payload: { projectId: string }) => void;

export class OrchestrationEventBus {
  private readonly eventListeners = new Set<EventListener>();
  private readonly stateListeners = new Set<StateListener>();
  private readonly buffer: TimelineEvent[] = [];
  private readonly maxBuffer = 500;

  emit(event: TimelineEvent): void {
    this.buffer.push(event);
    if (this.buffer.length > this.maxBuffer) {
      this.buffer.shift();
    }
    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch {
        // Never allow a flaky subscriber to crash orchestration.
      }
    }
  }

  emitStateChanged(projectId: string): void {
    for (const listener of this.stateListeners) {
      try {
        listener({ projectId });
      } catch {
        // Ignore subscriber failure.
      }
    }
  }

  subscribe(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  subscribeState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  recent(projectId?: string, limit = 100): TimelineEvent[] {
    const filtered = projectId ? this.buffer.filter((e) => e.projectId === projectId) : this.buffer;
    return filtered.slice(-limit);
  }
}
