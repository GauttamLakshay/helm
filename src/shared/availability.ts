export interface Availability {
  target: string;
  globalOff: boolean;
  projectOff: boolean;
}
export type AvailabilityScope = 'project' | 'global';
export const assistantNames: Record<string,string> = {
  codex:'Codex', claude:'Claude', antigravity:'Antigravity', gemini:'Gemini',
  'openai-api':'OpenAI API', gguf:'Local GGUF', 'local-openai':'Local endpoint', relay:'Local Relay',
};
