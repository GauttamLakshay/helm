import type { Appearance, Recipe } from './build';
import type { KnowledgeInput } from './evolve';

export interface ProjectReview {
  id: string;
  label: string;
  date: string;
  source: string;
  evidence: string[];
  suggestion: string;
}

export interface ExperienceAPI {
  prepareHandoff(project:string, options:{
    next:string; notes:{id:string;updated:string}[]; git:boolean;
  }):Promise<{text:string; redacted:number; clipped:number}>;
  projectReviews(project: string): Promise<ProjectReview[]>;
  projectLessons(project: string, recipe: Recipe | 'custom'): Promise<{id:string; title:string; excerpt:string}[]>;
  personalLook(): Promise<Appearance | null>;
  rememberLook(look: Appearance | null): Promise<Appearance | null>;
}

export function lessonSource(topic: Recipe | 'workflow' | 'custom') {
  return 'Evolve review · '+topic+' · ';
}

export function draftLesson(review: ProjectReview, keep: string, change: string, includeEvidence: boolean): KnowledgeInput {
  const body = [
    keep.trim() && 'Keep\n'+keep.trim(),
    change.trim() && 'Change next time\n'+change.trim(),
    includeEvidence && 'Recorded evidence\n'+review.evidence.join('\n'),
  ].filter(Boolean).join('\n\n');
  return {kind:'Note', title:review.label.slice(0,160), body, source:review.source};
}
