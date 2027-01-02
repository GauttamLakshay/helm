import type { KnowledgeEntry, KnowledgeInput } from './evolve';
import type { VerificationState } from './forge';

export type Verdict = 'helped' | 'missed';
export interface SkillResult {
  id: string;
  title: string;
  updated: string;
  excerpt: string;
  shortened: boolean;
  sharedUntil: number | null;
  matches: string[];
  helped: number;
  missed: number;
  verdict: Verdict | null;
  version?: number;
  verificationState?: VerificationState;
  licenseKnown?: boolean;
  limitation?: string;
  hasPendingDraft?: boolean;
  lintErrors?: number;
  lintWarnings?: number;
}
export interface SkillQuery {
  text: string;
  offset?: number;
  work?: string;
  suggest?: boolean;
}
export interface SkillsAPI {
  findSkills(project:string, query:SkillQuery):Promise<{items:SkillResult[]; total:number; shared:number; nextExpiry:number|null}>;
  stopSkillSharing(project:string):Promise<void>;
  shareSkill(project:string, id:string, preview:Pick<SkillResult,'title'|'excerpt'|'updated'>|null):Promise<void>;
  readSkill(project:string, id:string):Promise<KnowledgeEntry>;
  rateSkill(project:string, id:string, updated:string, work:string, verdict:Verdict|null):Promise<void>;
}

// Read just the title as a hint. Preserve the entire untrusted file for review.
// No YAML execution, referenced file loading, HTML rendering or installation.
export function skillDraft(filename:string, content:string): KnowledgeInput {
  const body = content.replace(/^\uFEFF/,'').trim();
  if (!/\.md$/i.test(filename) || !body || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body))
    throw new Error('Choose a plain text Markdown file.');
  if (body.length > 64000) throw new Error('Choose a skill with up to 64,000 characters.');
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body)?.[1];
  const name = front?.match(/^name:[ \t]*(.+)$/mi)?.[1].trim().replace(/^["']|["']$/g,'');
  const file = filename.split(/[\\/]/).pop()!;
  const title = name || body.match(/^#\s+(.+)$/m)?.[1].trim() || file.replace(/\.md$/i,'');
  return {kind:'Skill',title:title.slice(0,160),body,source:file.slice(0,2048)};
}

export const starters = [
  ['Dashboard layout and UI hierarchy',
    'For dashboards and data-heavy screens, sketch the first decision the user makes. Give that action the strongest contrast. Align numeric columns and use tabular figures. Show a useful empty state before adding charts. Check at 360px and 1280px with long labels, keyboard navigation and 200% zoom.'],
  ['CSV export for expense trackers',
    'For an expense report, keep amounts numeric and dates unambiguous. Escape embedded quotes and quote fields containing commas, quotes or line breaks. Guard spreadsheet formula prefixes in untrusted text cells. Round-trip a Unicode label, a refund, a blank field and a multiline description. Verify the total matches the filtered view.'],
  ['3D horror game lighting',
    'Block out a playable route at player eye height. Use a light source to point toward the next landmark and reserve the deepest shadows for optional paths. Separate silhouettes from the background. Walk the route with effects disabled, then inspect frame time and readability at the darkest point.'],
  ['Accessible motion and animation',
    'Use motion to explain which element changed. Keep the origin anchored, animate transform and opacity, and make rapid reversals start from the current position. Provide a reduced-motion path. Test interruption, keyboard focus and a slow device before keeping the animation.'],
  ['Game audio and spatial cues',
    'Place ambience, action sounds and dialogue on separate buses. Use distance falloff and leave room for peaks when sounds overlap. Pair important off-screen cues with visual feedback. Check headphones, mono playback and muted play. Verify that transitions do not click.'],
  ['Video editing and captions',
    'Choose the target aspect ratio and frame rate before cutting. Mark the one idea each shot must convey. Keep captions clear of controls and high contrast on bright and dark frames. Check the export on a small screen with sound off, then check dialogue sync near the end.'],
].map(([title,body]):KnowledgeInput=>({title,body,kind:'Skill',source:'Helm starter · v1'}));
