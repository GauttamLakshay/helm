import { z } from 'zod';

export const appearance = z.object({
  accent: z.string().regex(/^#[a-f0-9]{6}$/i),
  radius: z.number().int().min(0).max(30),
  font: z.enum(['system','serif','mono']),
  title: z.string().trim().max(64),
  density: z.enum(['compact','normal','airy']),
  dark: z.boolean().optional(),
});
export type Appearance = z.infer<typeof appearance>;
export const defaultLook: Appearance = {accent:'#f5f5f5',radius:16,font:'system',title:'',density:'normal'};
export const buildRequest = z.object({
  prompt: z.string().trim().min(1).max(2400),
  target: z.object({host: z.string().min(1).max(48), model: z.string().min(1).max(128), workerId:z.string().uuid().optional(), local:z.boolean().optional()}).optional(),
  from: z.string().uuid().optional(),
  design: appearance.optional(),
  repair: z.boolean().default(false),
});
export type BuildRequest = z.infer<typeof buildRequest>;
export type BuildStep = 'Preparing' | 'Generating' | 'Checking' | 'Repairing' | 'Saving';
export interface AppBuild {
  id: string;
  folder: string;
  createdAt: string;
  engine: string;
  calls: number;
  checks: string[];
  digest: string;
  title?: string;
  tasks?: {label:string;done:boolean}[];
  recipe?: Recipe;
  design?: Appearance;
  parent?: string;
  requestKey?: string;
  origin?: 'new'|'edit'|'restore'|'reuse';
}
export type Recipe = 'expenses' | 'tasks' | 'records';

export function fieldsFrom(prompt:string):string[] {
  const list=prompt.match(/\b(?:with\s+)?(?:fields|columns)\s*:?\s*([^.!?]+)[.!?]?\s*$/i)?.[1];
  if (!list) return [];
  const fields=list.replace(/,?\s+and\s+/gi,',').split(',').map(f=>f.trim());
  if (fields.length < 2 || fields.length > 10 || fields.some(f=>!/^\p{L}[\p{L}\p{N} _-]{0,29}$/u.test(f))) return [];
  return new Set(fields.map(f=>f.toLowerCase())).size===fields.length ? fields : [];
}

export function recipeFor(prompt: string): Recipe | undefined {
  if (/\b(login|sync|accounts?|multiplayer|firebase|api|authentication|cloud|react|nextjs|android|ios)\b/i.test(prompt)) return;
  if (/\b(server|database|backend)\b/i.test(prompt) && !/\b(local|sqlite)\b/i.test(prompt)) return;
  if (/\b(fields|columns)\b/i.test(prompt)) return fieldsFrom(prompt).length ? 'records' : undefined;
  const expenses = /\b(expenses?|spending|expenditures?)\b/i.test(prompt);
  const tasks = /\b(to[- ]?dos?|tasks?)\b/i.test(prompt);
  if (expenses === tasks) return;
  if (!/\b(tracker|track|tracking|manager|manage|organizer|list|to[- ]?dos?|dashboard|planner)\b/i.test(prompt)) return;
  return expenses ? 'expenses' : 'tasks';
}

export interface BuildJournal {
  prompt: string;
  step: BuildStep | 'Stopped' | 'Failed' | 'Saved';
  engine: string;
  at: string;
  error?: string;
  from?: string;
}
export interface BuildQuota { limit:number|null; used:number }
export type BuildTarget=NonNullable<BuildRequest['target']>;
export interface BuildState {
  builds:AppBuild[];
  step:BuildStep|null;
  journal?:BuildJournal;
  targets:BuildTarget[];
  recommendation?:BuildTarget;
  quota:BuildQuota;
  paused:boolean;
  liveId?:string;
}
