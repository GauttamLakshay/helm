import type { KnowledgeInput } from './evolve';

export const channels = {
  anthropic:'Anthropic skills', openai:'OpenAI skills', vercel:'Vercel skills',
  three:'Three.js skills', remotion:'Remotion skills', design:'Design resources',
  games:'Game development tools', audio:'Audio development', web:'web.dev articles', godot:'Godot releases',
};
export type Channel = keyof typeof channels;
export interface DiscoverySettings {
  daily:boolean;
  topics:string;
  sources:Channel[];
  repository:string;
}
export const defaults:DiscoverySettings = {
  daily:false,topics:'',sources:Object.keys(channels) as Channel[],repository:'',
};
export interface DiscoveryItem {
  key:string;
  channel:string;
  kind:'Skill'|'Resource'|'Release'|'Article';
  title:string;
  description:string;
  link:string;
  author:string;
  reason:string;
  score:number;
  found:number;
  hidden?:boolean;
  fresh?:boolean;
}
export interface DiscoveryState {
  settings:DiscoverySettings;
  items:DiscoveryItem[];
  last:number|null;
  running:boolean;
  reports:{channel:string;count:number;error?:string}[];
}
export interface DiscoveryAPI {
  discovery(project:string):Promise<DiscoveryState>;
  configureDiscovery(project:string,settings:DiscoverySettings):Promise<void>;
  scanDiscovery(project:string):Promise<void>;
  stopDiscovery(project:string):Promise<void>;
  dismissDiscovery(project:string,key:string,hide:boolean):Promise<void>;
  previewDiscovery(project:string,key:string):Promise<KnowledgeInput>;
  saveDiscovery(project:string,key:string,entry:KnowledgeInput):Promise<void>;
}
