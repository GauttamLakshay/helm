import { sourceText, type CanvasBoard, type CanvasCard } from '@shared/canvas';
import { getBridgeAPI } from './api';

type Snapshot = {
  board?: CanvasBoard;
  hasObscura: boolean;
  errors: Record<string, string>;
  running: Set<string>;
  error?: string;
  saving?: boolean;
};

const sessions = new Map<string, CanvasSession>();

// Keep in-flight cards alive across tab and project changes. Results always
// merge into the latest board for their original project, never the active tab.
export function canvasSession(id: string) {
  if (!sessions.has(id)) sessions.set(id, new CanvasSession(id));
  return sessions.get(id)!;
}

export class CanvasSession {
  private state: Snapshot = {hasObscura: false, errors: {}, running: new Set()};
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private loading = false;

  constructor(private id: string) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    sessions.set(this.id, this);
    this.listeners.add(listener);
    window.addEventListener('beforeunload', this.flush);
    if (!this.state.board && !this.loading) void this.load();
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener('beforeunload', this.flush);
      this.flush();
      this.release();
    };
  };

  private release() {
    if (!this.listeners.size && !this.state.running.size && !this.state.saving && sessions.get(this.id) === this) {
      sessions.delete(this.id);
    }
  }

  private emit(patch: Partial<Snapshot>) {
    this.state = {...this.state, ...patch};
    this.listeners.forEach(fn => fn());
  }

  private async load() {
    this.loading = true;
    try { this.emit(await getBridgeAPI().loadCanvas(this.id)); }
    catch (error) { this.emit({error: String(error)}); }
    finally { this.loading = false; }
  }

  update(patch: Partial<CanvasBoard>) {
    if (!this.state.board) return;
    this.emit({board: {...this.state.board, ...patch}, saving: true});
    clearTimeout(this.timer);
    this.timer = setTimeout(this.flush, 220);
  }

  flush = () => {
    if (!this.timer || !this.state.board) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    const {board} = this.state;
    void getBridgeAPI().saveCanvas(this.id, board).then(() => {
      if (board === this.state.board) this.emit({saving: false, error: undefined});
    }, error => {
      if (board === this.state.board) this.emit({saving: false, error: String(error)});
    }).finally(() => this.release());
  };

  patch(id: string, fields: Partial<CanvasCard>) {
    this.update({cards: this.state.board!.cards.map(c => c.id === id ? {...c, ...fields} : c)});
  }

  remove(id: string) {
    if (this.state.running.has(id)) return;
    this.update({cards: this.state.board!.cards.filter(c => c.id !== id)
      .map(c => c.source === id ? {...c, source: null} : c)});
  }

  async run(id: string) {
    const cards = this.state.board!.cards;
    const card = cards.find(c => c.id === id);
    if (!card || card.kind === 'note' || this.state.running.has(id)) return;
    const excerpt = sourceText(cards.find(c => c.id === card.source));
    if (card.source && (!excerpt || this.state.running.has(card.source))) return;
    this.emit({running: new Set(this.state.running).add(id), errors: {...this.state.errors, [id]: ''}});
    try {
      const api = getBridgeAPI();
      const result = card.kind === 'web'
        ? await api.capturePage(this.id, card.input.trim(), card.format)
        : await api.runCanvasAgent(this.id, {prompt: card.input, target: card.target, excerpt});
      this.patch(id, {result});
      this.flush();
    } catch (error) {
      this.emit({errors: {...this.state.errors, [id]: String(error).replace(/^Error: Error invoking remote method '[^']+': Error: /, '')}});
    } finally {
      const running = new Set(this.state.running);
      running.delete(id);
      this.emit({running});
      this.release();
    }
  }
}
