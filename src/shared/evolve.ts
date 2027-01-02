export const knowledgeKinds = ['Note', 'Source', 'Skill', 'Experiment'] as const;
export interface KnowledgeInput {
  kind: typeof knowledgeKinds[number];
  title: string;
  body: string;
  source: string;
}
export interface KnowledgeEntry extends KnowledgeInput {
  id: string;
  updated: string;
}
export interface LibraryPage {
  entries: KnowledgeEntry[];
  total: number;
  matches: number;
  bytes: number;
  lastBackup: string | null;
  dirty: boolean;
  dailyFolder: string | null;
  backupError: string | null;
  canSchedule: boolean;
}
export type BackupAction = 'save' | 'daily' | 'disable' | 'verify' | 'restore';
export interface EvolveAPI {
  library(project: string, query: string, offset: number): Promise<LibraryPage>;
  saveKnowledge(project: string, entry: KnowledgeInput, id?: string): Promise<void>;
  removeKnowledge(project: string, id: string): Promise<void>;
  knowledgeBackup(project: string, action: BackupAction, password: string): Promise<string | null>;
}
