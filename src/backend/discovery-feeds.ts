import { createHash } from 'node:crypto';
import { z } from 'zod';
import { channels, type DiscoveryItem, type DiscoverySettings } from '../shared/discovery';
import { skillDraft } from '../shared/skills';

export type Candidate=Omit<DiscoveryItem,'score'|'reason'|'found'|'hidden'> & {
  blob?:string;
};
export interface Feed {
  id:string;
  url:string;
  author:string;
  tags:string;
  kind:DiscoveryItem['kind'];
}
export type Loader=(url:string,signal:AbortSignal,limit:number)=>Promise<Buffer>;

const slug=/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_-][a-z0-9_.-]{0,99}$/i;
const hash=/^[a-f0-9]{40}$/;
export const settingsSchema=z.strictObject({
  daily:z.boolean(),topics:z.string().trim().max(200),
  sources:z.array(z.enum(Object.keys(channels) as [keyof typeof channels,...(keyof typeof channels)[]]))
    .max(Object.keys(channels).length).refine(ids=>new Set(ids).size===ids.length),
  repository:z.string().trim().max(200).transform(s=>s.replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'').replace(/\.git$/i,''))
    .refine(s=>!s||slug.test(s)),
}).refine(s=>!!s.repository||!!s.sources.length);

function catalog(id:string,author:string,tags:string,branch='main'):Feed {
  return {id,author,tags,kind:'Skill',url:'https://api.github.com/repos/'+author+'/git/trees/'+branch+'?recursive=1'};
}
function resources(id:string,author:string,tags:string,file='README.md'):Feed {
  return {id,author,tags,kind:'Resource',url:'https://raw.githubusercontent.com/'+author+'/master/'+file};
}
export function feeds(settings:DiscoverySettings) {
  const list:Feed[]=[
    catalog('anthropic','anthropics/skills','design documents testing'),
    catalog('openai','openai/skills','development deployment testing'),
    catalog('vercel','vercel-labs/agent-skills','web react frontend ui'),
    catalog('three','CloudAI-X/threejs-skills','3d game environment webgl'),
    catalog('remotion','remotion-dev/skills','video motion animation'),
    resources('design','bradtraversy/design-resources-for-developers','design ui frontend','readme.md'),
    resources('games','ellisonleao/magictools','game development assets'),
    resources('audio','olilarkin/awesome-musicdsp','audio sound dsp'),
    {id:'web',author:'web.dev',tags:'web browsers css',kind:'Article',url:'https://web.dev/static/blog/feed.xml'},
    {id:'godot',author:'godotengine/godot',tags:'game engine godot 3d',kind:'Release',url:'https://api.github.com/repos/godotengine/godot/releases/latest'},
  ];
  const enabled=list.filter(f=>settings.sources.some(id=>id===f.id));
  if(settings.repository&&!enabled.some(f=>f.author.toLowerCase()===settings.repository.toLowerCase()))
    enabled.push(catalog('repo:'+settings.repository,settings.repository,'','HEAD'));
  return enabled;
}

// Only known indexes and exact GitHub file revisions are fetched. Outbound resource links are inert.
export const download:Loader=async(url,signal,limit)=>{
  const dest=new URL(url);
  if(dest.protocol!=='https:'||dest.username||dest.password||dest.port||
    !['api.github.com','raw.githubusercontent.com','web.dev'].includes(dest.hostname))throw new Error('Unsupported source');
  const res=await fetch(url,{redirect:'error',credentials:'omit',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
    headers:{'User-Agent':'Helm-Desktop-Discovery/1.0','Accept':'*/*'}});
  if(!res.ok||!res.body||Number(res.headers.get('content-length'))>limit) {
    await res.body?.cancel();
    throw new Error(res.ok?'Index too large':'HTTP '+res.status);
  }
  const reader=res.body.getReader();
  const chunks:Buffer[]=[];
  let size=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit)throw new Error('Index too large');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally {await reader.cancel().catch(()=>{});}
};

function plain(text:string,max=300) {
  return text.slice(0,4000).replace(/<[^>]{0,500}>/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"')
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
}
function linkOf(raw:string) {
  try {
    if(!raw.startsWith('https://')||raw.length>700)return '';
    const url=new URL(raw);
    if(url.username||url.password||url.port||!url.hostname.includes('.')||/^[\d.]+$/.test(url.hostname))return '';
    for(const key of [...url.searchParams.keys()])if(/^utm_|^ref$/i.test(key))url.searchParams.delete(key);
    return url.href;
  } catch { return ''; }
}
function keyFor(value:string) {
  return createHash('sha256').update(value).digest('hex');
}

export function parseFeed(feed:Feed,raw:string) {
  const items=new Map<string,Candidate>();
  const add=(label:string,details:string,url:string,blob?:string)=>{
    const title=plain(label,150),link=linkOf(url);
    if(!title||!link||items.size>=1200)return;
    const key=keyFor(blob?'skill:'+blob:link);
    const description=plain(details);
    if(!items.has(key))items.set(key,{key,channel:feed.id,kind:feed.kind,author:feed.author,title,description,link,blob});
  };
  if(feed.kind==='Skill') {
    const data=JSON.parse(raw);
    if(data.truncated||!Array.isArray(data.tree)||typeof data.sha!=='string'||!hash.test(data.sha))
      throw new Error('Incomplete index');
    for(const file of data.tree) {
      if(file?.type!=='blob'||typeof file.path!=='string'||file.path.length>390||
        typeof file.sha!=='string'||!hash.test(file.sha)||file.size>256000)continue;
      const parts=file.path.split('/');
      if(parts.pop()!=='SKILL.md'||parts.some((s:string)=>!/^\.?[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(s)))continue;
      if(feed.id==='openai'&&!file.path.startsWith('skills/.curated/'))continue;
      if(!feed.id.startsWith('repo:')&&!file.path.startsWith('skills/'))continue;
      const name=String(parts.at(-1)??feed.author.split('/')[1]).replace(/[-_]/g,' ');
      add(name.charAt(0).toUpperCase()+name.slice(1),file.path,
        'https://github.com/'+feed.author+'/blob/'+data.sha+'/'+file.path,file.sha);
    }
  } else if(feed.kind==='Resource') {
    for(const line of raw.split('\n')) {
      if(line.length>4000||line.includes(':money_with_wings:'))continue;
      const row=/^\s*(?:\||[-*](?:\s+:[a-z_]+:)*)\s*\[([^\]]{1,180})\]\((https:\/\/[^\s)]+)\)\s*(?:\||[-–—])\s*([^|]+)/.exec(line);
      if(row)add(row[1],row[3],row[2]);
    }
  } else if(feed.kind==='Article') {
    // Read only the three plain fields in the fixed web.dev RSS feed. No external entities or embedded markup.
    for(const block of raw.split('<item>').slice(1,51)) {
      const field=(key:string)=>(block.split('<'+key+'>')[1]?.split('</'+key+'>')[0]??'')
        .trim().replace(/^<!\[CDATA\[|\]\]>$/g,'');
      const link=field('link');
      if(link.startsWith('https://web.dev/'))add(field('title'),field('description'),link);
    }
  } else {
    const release=JSON.parse(raw);
    if(typeof release.html_url==='string'&&release.html_url.startsWith('https://github.com/'+feed.author+'/releases/'))
      add('Godot · '+String(release.tag_name),String(release.body??''),release.html_url);
  }
  if(!items.size)throw new Error('No supported entries');
  return [...items.values()];
}

export async function readCandidate(item:Candidate,load:Loader,signal:AbortSignal) {
  if(item.kind!=='Skill')return {kind:'Source' as const,title:item.title,source:item.link,
    body:[item.description,'Listed by '+item.author].filter(Boolean).join('\n\n')};
  const match=/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([a-f0-9]{40})\/([a-zA-Z0-9_./-]*SKILL\.md)$/.exec(item.link);
  if(!match||!slug.test(match[1])||match[3].split('/').includes('..'))throw new Error('Invalid skill location.');
  const bytes=await load('https://raw.githubusercontent.com/'+match[1]+'/'+match[2]+'/'+match[3],signal,256000);
  const digest=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(digest!==item.blob)throw new Error('The file differs from its index. Check again.');
  const draft=skillDraft('SKILL.md',new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  return {...draft,source:item.link};
}
