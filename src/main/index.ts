import { prepareHandoff } from '../backend/project-handoff';
import { registerEvolve } from './evolve';
import type { Appearance, BuildTarget } from '../shared/build';
import { styleApp } from '../backend/build-design';
import { selectWorker } from '../backend/relay-routing';
import { archiveApp } from '../backend/app-package';
import { startSite } from '../backend/site-runtime.cjs';
import { renderBuild,previewDraft } from './app-preview';
import { checkApp, previewApp } from './app-preview';
import { AppBuilder } from '../backend/app-builder';
import type { BuildRequest } from '../shared/build';
import { localUsage, readCodeMap, summarizeLog } from '../backend/toolbox';
import type { UsageHost } from '../shared/toolbox';
import { initSyntax } from '../backend/syntax';
import { capturePage } from '../backend/obscura';
import type { CanvasBoard, CanvasTask, WebFormat } from '../shared/canvas';
import { randomUUID } from 'node:crypto';
import { findProgram, launchSpec } from '../backend/launch';
import type { LaunchAccess } from '../shared/types';
import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { HelmDB } from '../backend/db';
import { BridgeGateway } from '../backend/bridge-gateway';
import { HelmService } from '../backend/service';
import type {
  CreateProjectInput,
  SaveAgentInput,
  SaveMemoryInput,
  SaveProviderConfigInput,
} from '../shared/ipc';
import type { CollaborationMode, ProviderId, StartWorkflowInput, TaskCategory } from '../shared/types';
import { ElectronSecretVault } from './secret-store';

let mainWindow: BrowserWindow | null = null;
let service: HelmService | null = null;
let gateway: BridgeGateway | null = null;
let unsubEvents: (() => void) | null = null;
let unsubState: (() => void) | null = null;

function createMainWindow(): BrowserWindow {
  const preloadPath = path.join(__dirname, 'preload.cjs');
  const win = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#171717',
    title: 'Helm — Universal AI Orchestration Platform',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  win.once('ready-to-show', () => {
    if (!process.env.HELM_HEADLESS_CAPTURE) {
      win.show();
    }
  });

  // Harden navigation: never allow external URLs to hijack the desktop shell.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isAllowedDev = devUrl && targetUrl.startsWith(devUrl);
    const isLocalFile = targetUrl.startsWith('file://');
    if (!isAllowedDev && !isLocalFile) {
      event.preventDefault();
    }
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[Helm] Failed to load ${validatedURL}: (${errorCode}) ${errorDescription}`);
    if (!process.env.HELM_HEADLESS_CAPTURE) {
      win.show();
      const safeUrl = validatedURL.replace(/[<>&"]/g, '');
      const safeErr = errorDescription.replace(/[<>&"]/g, '');
      void win.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(
          `<!doctype html><body style="background:#0b0f15;color:#e6edf6;font-family:Segoe UI,sans-serif;padding:32px">` +
            `<h2 style="color:#fb7185;margin-top:0">Helm failed to load UI</h2>` +
            `<p>URL: <code>${safeUrl}</code></p>` +
            `<p>Error (${errorCode}): <code>${safeErr}</code></p>` +
            `<p style="color:#93a4ba">Run <code>npm run dev</code> or <code>npm run build && npm start</code>.</p></body>`
        )}`
      );
    }
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Helm] Renderer process exited:', details.reason, details.exitCode);
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  return win;
}

function registerIpc(svc: HelmService, dataDir: string): void {
  ipcMain.handle('helm:availability', (_e,id:string) => svc.availability(id));
  ipcMain.handle('helm:setAvailability', (event,id:string,scope:import('../shared/availability').AvailabilityScope,target:string,off:boolean) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Change availability in Helm desktop.');
    return svc.setAvailability(id,scope,target,off);
  });
  ipcMain.handle('helm:prepareHandoff', (event,id:string,request:unknown)=>{
    if (event.sender !== mainWindow?.webContents) throw new Error('Use Helm desktop to prepare a handoff.');
    return prepareHandoff(svc.db,svc.security,id,request,project=>svc.getGitStatus(project));
  });
  ipcMain.handle('helm:findSkills', (event,id:string,query:unknown)=>{
    if(event.sender !== mainWindow?.webContents) throw new Error('Open Helm to search skills.');
    return svc.db.skills.find(id,query,svc.security);
  });
  ipcMain.handle('helm:stopSkillSharing', (event,id:string)=>{
    if(event.sender!==mainWindow?.webContents)throw new Error('Open Helm to stop sharing.');
    svc.db.skills.stopSharing(id);
  });
  ipcMain.handle('helm:shareSkill', (event,id:string,key:string,preview:unknown)=>{
    if(event.sender !== mainWindow?.webContents || event.senderFrame!==mainWindow.webContents.mainFrame)
      throw new Error('Open Helm to share skills.');
    svc.db.skills.share(id,key,preview,svc.security);
  });
  ipcMain.handle('helm:readSkill', (event,id:string,key:string)=>{
    if(event.sender !== mainWindow?.webContents) throw new Error('Open Helm to read skills.');
    return svc.db.skills.read(id,key);
  });
  ipcMain.handle('helm:rateSkill', (event,id:string,key:string,updated:string,work:string,verdict:unknown)=>{
    if(event.sender !== mainWindow?.webContents) throw new Error('Open Helm to rate skills.');
    svc.db.skills.rate(id,key,updated,work,verdict);
  });
  const forgeDesktop = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
      throw new Error('Open Helm to use Skill Forge.');
    }
    return svc.db.forge;
  };
  ipcMain.handle('helm:forgeDrafts', (e,id:string) => forgeDesktop(e).listDrafts(id, svc.security));
  ipcMain.handle('helm:openForgeDraft', (e,id:string,draftId:string) => forgeDesktop(e).openDraft(id, draftId));
  ipcMain.handle('helm:saveForgeDraft', (e,id:string,input:import('../shared/forge').ForgeDraftInput) =>
    forgeDesktop(e).saveDraft(id, input, svc.security));
  ipcMain.handle('helm:discardForgeDraft', (e,id:string,draftId:string) => forgeDesktop(e).discardDraft(id, draftId));
  ipcMain.handle('helm:previewForgeDraft', (e,id:string,input:import('../shared/forge').ForgeDraftInput) =>
    forgeDesktop(e).preview(id, input, svc.security));
  ipcMain.handle('helm:approveForgeDraft', (e,id:string,draftId:string,expectedUpdatedAt:string,confirmReviewed:boolean) =>
    forgeDesktop(e).approveDraft(id, draftId, expectedUpdatedAt, confirmReviewed, svc.security));
  ipcMain.handle('helm:startForgeFromReview', (e,id:string,reviewId:string,keep:string,change:string,includeEvidence:boolean) =>
    forgeDesktop(e).createDraftFromReview(id, reviewId, keep, change, includeEvidence));
  ipcMain.handle('helm:startForgeFromEntry', (e,id:string,entryId:string) =>
    forgeDesktop(e).createDraftFromEntry(id, entryId));
  ipcMain.handle('helm:startForgeFromDiscovery', (e,id:string,key:string,entry:import('../shared/evolve').KnowledgeInput) =>
    forgeDesktop(e).createDraftFromDiscovery(id, key, entry));
  ipcMain.handle('helm:skillHistory', (e,id:string,skillId:string) => forgeDesktop(e).history(id, skillId, svc.security));
  ipcMain.handle('helm:diffSkillRevisions', (e,id:string,skillId:string,fromId:string,toId:string) =>
    forgeDesktop(e).diff(id, skillId, fromId, toId));
  ipcMain.handle('helm:rollbackSkill', (e,id:string,skillId:string,targetId:string,expectedActiveId:string) =>
    forgeDesktop(e).rollback(id, skillId, targetId, expectedActiveId, svc.security));
  ipcMain.handle('helm:forgeRefinementPrompt', (e,id:string,draftId:string,includeEvidence:boolean) =>
    forgeDesktop(e).refinementPrompt(id, draftId, includeEvidence, svc.security));
  const experience = svc.db.experience;
  ipcMain.handle('helm:projectReviews', (_e,id:string)=>experience.reviews(svc.db,id));
  ipcMain.handle('helm:projectLessons', (_e,id:string,topic:import('../shared/build').Recipe|'custom')=>experience.lessons(id,topic));
  ipcMain.handle('helm:personalLook', ()=>experience.look());
  ipcMain.handle('helm:rememberLook', (event,look:Appearance|null)=>{
    if (event.sender !== mainWindow?.webContents) throw new Error('Use Helm desktop to save a style.');
    return experience.remember(look);
  });
  registerEvolve(svc.db.evolve, () => mainWindow);
  const discovery=svc.db.discovery;
  const desktop=(event:Electron.IpcMainInvokeEvent)=>{
    if(event.sender!==mainWindow?.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)
      throw new Error('Open Helm to use discovery.');
    return discovery;
  };
  ipcMain.handle('helm:discovery',(e,id:string)=>desktop(e).state(id));
  ipcMain.handle('helm:configureDiscovery',(e,id:string,settings:unknown)=>desktop(e).configure(id,settings));
  ipcMain.handle('helm:scanDiscovery',(e,id:string)=>desktop(e).scan(id));
  ipcMain.handle('helm:stopDiscovery',(e,id:string)=>desktop(e).stop(id));
  ipcMain.handle('helm:dismissDiscovery',(e,id:string,key:string,hide:boolean)=>desktop(e).dismiss(id,key,hide));
  ipcMain.handle('helm:previewDiscovery',(e,id:string,key:string)=>desktop(e).preview(id,key));
  ipcMain.handle('helm:saveDiscovery',(e,id:string,key:string,entry:import('../shared/evolve').KnowledgeInput)=>desktop(e).save(id,key,entry));
  const check=()=>void discovery.tick().catch(()=>console.warn('Could not check discovery sources.'));
  const timer=setInterval(check,15*60_000);
  app.once('before-quit',()=>{clearInterval(timer);discovery.close();});
  check();
  svc.relay.onChange = () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('helm:relayChanged');
  };
  svc.relay.ggufScript = path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'python-sidecar', 'relay_gguf.py');
  svc.relay.confirm = async (id, target, prompt) => {
    const project = svc.db.getProject(id);
    if (!mainWindow || mainWindow.isDestroyed() || !project) return false;
    mainWindow.show();
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'question', title: 'Local Relay', message: 'Send a task to ' + target + '?',
      detail: project.name + '\n' + project.workspacePath + '\n\nThe prompt may include source code. External tools use their own account and permissions.\n\n' + prompt.slice(0, 1600),
      buttons: ['Deny', 'Allow once'], cancelId: 0, defaultId: 0,
    });
    return answer.response === 1;
  };
  const builder = new AppBuilder(svc.db,{
    approve:async root=>{
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      const response = await dialog.showMessageBox(mainWindow,{
        type:'question', message:'Save this app after it passes checks?',
        detail:'Helm will create a new helm-app folder with a browser app and optional Node / SQLite server in '+root+'. Existing files stay untouched.',
        buttons:['Cancel','Build and save'],defaultId:1,cancelId:0,
      });
      return response.response === 1;
    },
    check:checkApp,
    redact:text=>svc.security.redact(text).text,
    generate:(id,prompt,target,signal)=>{
      if (!gateway) throw new Error('Desktop relay unavailable.');
      return gateway.runBuildAgent(id,prompt,target,signal);
    },
    progress:()=>svc.relay.onChange(),
  });
  const live = new Map<string,{id:string;url:string;stop:()=>Promise<void>}>();
  const launching=new Set<string>();
  async function stopSite(id:string) {
    const site=live.get(id);
    live.delete(id);
    if(site)await site.stop();
    svc.relay.onChange();
  }
  app.on('before-quit',()=>{
    const pending=[...live.values()];
    live.clear();
    for(const site of pending)void site.stop().catch(err=>console.error('[Helm] Failed to stop local app server:',err));
  });
  ipcMain.handle('helm:buildState', (_,id:string)=>{
    const project = svc.db.getProject(id);
    if (!project) throw new Error('Unknown project.');
    const agents=svc.db.listAgents(id);
    const workers=project.relayOnly ? svc.relay.workers(id).filter(w=>agents.some(a=>
      a.enabled && a.providerId==='relay' && a.model===w.channel)) : [];
    const targets=workers.flatMap(w=>w.models.map(model=>({host:w.host,model,workerId:w.id,
      local:!!w.onDemand && w.selection==='gguf' && w.host==='gguf'})));
    let recommendation:BuildTarget|undefined;
    const available=workers.filter(w=>!w.busy && w.policy!=='reserve');
    const local=available.filter(w=>w.selection==='gguf' && w.onDemand && w.host==='gguf');
    if(available.length) {
      const pick=selectWorker(svc.db,local.length?local:available,agents,
        {role:'developer',category:'implementation'});
      recommendation=targets.find(t=>t.workerId===pick.worker.id && t.model===pick.model);
    }
    return {...builder.state(id),targets,recommendation,paused:svc.db.launchSettings(id).access==='off',
      journal:svc.db.buildJournal(id),quota:svc.db.buildQuota(id),liveId:live.get(id)?.id};
  });
  ipcMain.handle('helm:checkFeature',(event,id:string,index:number,done:boolean)=>{
    if(event.sender!==mainWindow?.webContents)throw Error('Desktop access required.');
    svc.db.checkFeature(id,index,done);
    svc.relay.onChange();
  });
  ipcMain.handle('helm:buildLimit',(event,id:string,limit:number|null)=>{
    if(event.sender!==mainWindow?.webContents) throw Error('Desktop access required.');
    svc.db.setBuildLimit(id,limit);
    svc.relay.onChange();
  });
  ipcMain.handle('helm:previewDraft',(event,id:string,buildId:string,design:Appearance,phone:boolean)=>{
    if(event.sender!==mainWindow?.webContents) throw Error('Desktop access required.');
    return previewDraft(styleApp(builder.snapshot(id,buildId).html,design),!!phone);
  });
  ipcMain.handle('helm:renderBuild', (event,id:string,buildId:string,design:Appearance|undefined,phone:boolean)=>{
    if(event.sender!==mainWindow?.webContents) throw Error('Desktop access required.');
    const {html}=builder.snapshot(id,buildId);
    return renderBuild(design ? styleApp(html,design) : html,!!phone);
  });
  ipcMain.handle('helm:buildApp', (e,id:string,request:BuildRequest)=>{
    if (e.sender !== mainWindow?.webContents) throw new Error('Desktop access required.');
    return builder.build(id,request);
  });
  ipcMain.handle('helm:stopBuild', (_,id:string)=>builder.cancel(id));
  ipcMain.handle('helm:openBuild', async(e,id:string,buildId:string,action:string)=>{
    if (!mainWindow || e.sender !== mainWindow.webContents) throw new Error('Desktop access required.');
    if(action==='stop')return stopSite(id);
    if(action==='folder')return shell.showItemInFolder(builder.read(id,buildId).file);
    const {html,info}=builder.snapshot(id,buildId);
    if (action==='preview') return previewApp(html,info);
    if (action==='export'){
      const result=await dialog.showSaveDialog(mainWindow,{defaultPath:'helm-app-'+info.id.slice(0,8)+'.zip',
        title:'Export app without private data',filters:[{name:'App package',extensions:['zip']}]});
      if(result.canceled||!result.filePath)return;
      if(!result.filePath.toLowerCase().endsWith('.zip'))throw Error('Choose a .zip filename.');
      fs.writeFileSync(result.filePath,archiveApp(html),{mode:0o600,flag:'wx'});
      shell.showItemInFolder(result.filePath);
      return;
    }
    if(action==='launch'){
      if(svc.db.launchSettings(id).access==='off')throw Error('Project access is off.');
      const current=live.get(id);
      if(current?.id===buildId)return shell.openExternal(current.url);
      if(launching.has(id))throw Error('Already starting this site.');
      launching.add(id);
      try{
        const ok=await dialog.showMessageBox(mainWindow,{type:'question',message:'Run this app locally?',
          detail:'Open this version in your browser. Its private server runs on this computer until stopped or Helm closes. Data is stored in a separate SQLite database per version. Only launch code you trust.'+
            (current?' This will stop the previous version.':''),
          buttons:['Cancel','Launch locally'],cancelId:0,defaultId:0});
        if(!ok.response)return;
        const dir=path.join(dataDir,'app-data');
        fs.mkdirSync(dir,{recursive:true,mode:0o700});
        const site=await startSite(html,path.join(dir,info.id+'.sqlite'));
        if(!svc.db.getProject(id)||svc.db.launchSettings(id).access==='off'){await site.stop();return;}
        if(current)await current.stop();
        live.set(id,{id:buildId,...site});
        svc.relay.onChange();
        return shell.openExternal(site.url);
      } finally {launching.delete(id);}
    }
    throw new Error('Unknown build action.');
  });
  ipcMain.handle('helm:codeMap', (_, id: string) => readCodeMap(svc, id));
  ipcMain.handle('helm:localUsage', (_, host: UsageHost) => localUsage(host));
  ipcMain.handle('helm:summarizeLog', (_, input: string) => summarizeLog(input, svc.security));
  ipcMain.handle('helm:loadCanvas', (_, id: string) => ({
    board: svc.db.loadCanvas(id), hasObscura: Boolean(findProgram('obscura')),
  }));
  ipcMain.handle('helm:saveCanvas', (_, id: string, board: CanvasBoard) => svc.db.saveCanvas(id, board));
  ipcMain.handle('helm:runCanvasAgent', (_, id: string, task: CanvasTask) => {
    if (!gateway) throw new Error('Desktop bridge unavailable.');
    return gateway.runCanvasAgent(id, task);
  });
  let captures = 0;
  ipcMain.handle('helm:capturePage', async (_, id: string, url: string, format: WebFormat) => {
    if (!svc.db.getProject(id)) throw new Error('Unknown project.');
    if (captures >= 3) throw new Error('Three pages are already loading. Try again shortly.');
    captures++;
    try { return await capturePage(url, format, svc.security); }
    finally { captures--; }
  });
  ipcMain.handle('helm:agentActivity', (_, id: string) => {
    const active = svc.providers.activity(id);
    if (!svc.db.getProject(id)?.relayOnly) return active;
    const idle = svc.db.launchSettings(id).profiles
      .filter(p => !active.some(r => r.channel === p.channel && r.name === p.host))
      .map(p => ({agentId: p.id, name: p.host, channel: p.channel, status: 'sleeping'}));
    return [...active, ...idle];
  });
  ipcMain.handle('helm:pairPanel', (_, id: string, enabled: boolean) => {
    if (!gateway) throw new Error('Desktop bridge unavailable.');
    return gateway.pairPanel(id, enabled);
  });
  ipcMain.handle('helm:launchAccess', async (_, id: string, access: LaunchAccess) => {
    const project = svc.db.getProject(id);
    if (!project?.relayOnly || !mainWindow || !['ask', 'turbo', 'off'].includes(access)) throw new Error('Invalid access setting.');
    if (access === 'turbo') {
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'warning', message: 'Enable Turbo for ' + project.name + '?',
        detail: 'Paired callers and project agents can run configured relay tools without another prompt. Project context can leave this machine and use quota. Build can also save new apps without asking. This setting persists until changed.',
        buttons: ['Cancel', 'Enable Turbo'], cancelId: 0, defaultId: 0,
      });
      if (!answer.response) return;
    }
    svc.db.saveLaunchSettings(id, {...svc.db.launchSettings(id), access});
    if (access === 'off') {
      builder.cancel(id);
      stopSite(id);
      gateway?.pairPanel(id, false);
      svc.relay.cancelProject(id);
    }
    svc.relay.onChange();
  });
  ipcMain.handle('helm:removeLauncher', (_, id: string, profileId: string) => {
    const settings = svc.db.launchSettings(id);
    settings.profiles = settings.profiles.filter(p => p.id !== profileId);
    svc.db.saveLaunchSettings(id, settings);
    for (const job of svc.relay.list(id)) {
      if (job.route?.workerId === profileId) svc.relay.reply(id, job.id, null);
    }
    svc.relay.onChange();
  });
  ipcMain.handle('helm:addLauncher', async (_, id: string, input: unknown) => {
    const project = svc.db.getProject(id);
    if (!project?.relayOnly || !mainWindow) throw new Error('Open a Local Relay project first.');
    const spec = launchSpec.parse(input);
    if (!svc.db.listAgents(id).some(a => a.enabled && a.providerId === 'relay' && a.model === spec.channel)) {
      throw new Error('Select an enabled channel.');
    }
    const pick = async (title: string) => {
      const result = await dialog.showOpenDialog(mainWindow!, { title, properties: ['openFile'] });
      return result.filePaths[0];
    };
    const executable = findProgram(spec.host) ?? await pick('Choose trusted executable for ' + spec.host);
    if (!executable) return;
    if (process.platform === 'win32' && !executable.toLowerCase().endsWith('.exe')) throw new Error('Select a native .exe application.');
    let ggufPath: string | undefined;
    if (spec.host === 'gguf') {
      ggufPath = await pick('Choose local GGUF model');
      if (!ggufPath) return;
      if (!ggufPath.toLowerCase().endsWith('.gguf')) throw new Error('Select a GGUF model.');
      spec.models = [path.parse(ggufPath).name.replace(/[^A-Za-z0-9._+-]/g, '_')];
    }
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'question', message: 'Allow on-demand startup in ' + project.name + '?',
      detail: [executable, ggufPath, spec.channel + ' → ' + spec.host, spec.models.join(', '),
        'This executable runs with your user permissions in the project folder. Only add trusted tools. Turbo allows automatic launches.'].filter(Boolean).join('\n'),
      buttons: ['Cancel', 'Save launcher'], defaultId: 0, cancelId: 0,
    });
    if (!answer.response) return;
    const settings = svc.db.launchSettings(id);
    settings.profiles.push({...launchSpec.parse(spec), executable, ggufPath, id: randomUUID()});
    svc.db.saveLaunchSettings(id, settings);
    svc.relay.onChange();
  });
  ipcMain.handle('helm:relayState', (_, projectId: string) => {
    if (!svc.db.getProject(projectId)) throw new Error('Unknown project.');
    return {
      detected: ['codex','claude','antigravity'].filter(host=>findProgram(host)),
      settings: svc.db.launchSettings(projectId),
      paired: gateway?.paired(projectId) ?? false,
      extension: path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'helm-panel'),
      folder: svc.relay.folder(projectId),
      jobs: svc.relay.list(projectId),
      workers: svc.relay.workers(projectId),
      dataDir,
      client: app.isPackaged ? path.join(process.resourcesPath, 'relay-client.mjs')
        : path.join(app.getAppPath(), 'scripts', 'relay-client.mjs'),
      gguf: path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'python-sidecar', 'relay_gguf.py'),
      worker: app.isPackaged ? path.join(process.resourcesPath, 'relay-worker.mjs')
        : path.join(app.getAppPath(), 'scripts', 'relay-worker.mjs'),
    };
  });
  ipcMain.handle('helm:replyRelay', (_, projectId: string, id: string, reply: string | null) =>
    svc.relay.reply(projectId, id, reply));
  ipcMain.handle('helm:pickDirectory', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Local Code Workspace',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('helm:getAppInfo', () => ({
    version: app.getVersion(),
    platform: process.platform,
    dataDir,
    encryptionBackend: svc.getEncryptionBackend(),
  }));

  ipcMain.handle('helm:listProjects', () => svc.listProjects());
  ipcMain.handle('helm:createProject', (_e, input: CreateProjectInput) => svc.createProject(input));
  ipcMain.handle('helm:updateProject', (_e, projectId: string, patch) => svc.updateProject(projectId, patch));
  ipcMain.handle('helm:deleteProject', async (_e, projectId: string) => {
    if (svc.db.evolve.size(projectId).total) {
      if (!mainWindow) return;
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'warning', message: 'Remove '+svc.db.evolve.projectName(projectId)+' from Helm?',
        detail: 'This deletes its local Evolve library and stops daily backups. Saved backup files stay in place. To back up first, cancel and open More → Evolve.',
        buttons: ['Cancel','Remove project'], cancelId: 0, defaultId: 0,
      });
      if (answer.response !== 1) return;
    }
    builder.cancel(projectId);
    stopSite(projectId);
    return svc.deleteProject(projectId);
  });
  ipcMain.handle('helm:getProjectState', (_e, projectId: string) => svc.getProjectState(projectId));

  ipcMain.handle('helm:saveAgent', (_e, input: SaveAgentInput) => svc.saveAgent(input));
  ipcMain.handle('helm:deleteAgent', (_e, agentId: string) => svc.deleteAgent(agentId));

  ipcMain.handle('helm:estimateWorkflow', (_e, input: StartWorkflowInput) => svc.estimateWorkflow(input));
  ipcMain.handle('helm:startWorkflow', (_e, input: StartWorkflowInput) => svc.startWorkflow(input));
  ipcMain.handle('helm:pauseWorkflow', (_e, runId: string) => svc.pauseWorkflow(runId));
  ipcMain.handle('helm:resumeWorkflow', (_e, runId: string) => svc.resumeWorkflow(runId));
  ipcMain.handle('helm:cancelWorkflow', (_e, runId: string) => svc.cancelWorkflow(runId));
  ipcMain.handle('helm:resolveApproval', (_e, approvalId: string, decision: 'approved' | 'denied') =>
    svc.resolveApproval(approvalId, decision)
  );

  ipcMain.handle('helm:getGitStatus', (_e, projectId: string) => svc.getGitStatus(projectId));
  ipcMain.handle('helm:getFileDiff', (_e, projectId: string, relPath: string) => svc.getFileDiff(projectId, relPath));
  ipcMain.handle('helm:createSnapshot', (_e, projectId: string, label: string) => svc.createSnapshot(projectId, label));
  ipcMain.handle('helm:rollbackSnapshot', (_e, projectId: string, snapshotId: string) =>
    svc.rollbackSnapshot(projectId, snapshotId)
  );
  ipcMain.handle('helm:runProjectTests', (_e, projectId: string, command?: string) =>
    svc.runProjectTests(projectId, command)
  );

  ipcMain.handle('helm:saveMemory', (_e, input: SaveMemoryInput) => svc.saveMemory(input));
  ipcMain.handle('helm:deleteMemory', (_e, memoryId: string) => svc.deleteMemory(memoryId));

  ipcMain.handle('helm:listCredentialStatuses', () => svc.listCredentialStatuses());
  ipcMain.handle('helm:saveProviderConfig', (_e, input: SaveProviderConfigInput) => svc.saveProviderConfig(input));
  ipcMain.handle('helm:revokeProviderCredential', (_e, providerId: ProviderId) =>
    svc.revokeProviderCredential(providerId)
  );
  ipcMain.handle('helm:testProviderConnection', (_e, providerId: ProviderId,projectId?:string) =>
    svc.testProviderConnection(providerId,projectId)
  );
  ipcMain.handle('helm:listAuditLogs', (_e, projectId?: string) => svc.listAuditLogs(projectId));

  // Helm 2.0 Optimizer, Context Compiler, Router, Benchmarks & Official Host Setup
  ipcMain.handle('helm:getOptimizerOverview', (_e, projectId: string) => svc.getOptimizerOverview(projectId));
  ipcMain.handle('helm:compileContextPreview', (_e, projectId: string, objective: string, mode: CollaborationMode) =>
    svc.compileContextPreview(projectId, objective, mode)
  );
  ipcMain.handle('helm:evaluateDelegation', (_e, projectId: string, objective: string, mode: CollaborationMode) =>
    svc.evaluateDelegation(projectId, objective, mode)
  );
  ipcMain.handle('helm:runVerification', (_e, projectId: string) => svc.runVerification(projectId));
  ipcMain.handle(
    'helm:recordRoutingFeedback',
    (_e, projectId: string, providerId: ProviderId, model: string, category: TaskCategory, accepted: boolean) =>
      svc.recordRoutingFeedback(projectId, providerId, model, category, accepted)
  );
  ipcMain.handle('helm:setProviderTokenLimit', (_e, providerId: ProviderId, maxTokens: number) =>
    svc.setProviderTokenLimit(providerId, maxTokens)
  );
  ipcMain.handle('helm:runBenchmark', (_e, projectId: string, taskTitle: string, objective: string, simulated: boolean) =>
    svc.runBenchmark(projectId, taskTitle, objective, simulated)
  );
  ipcMain.handle('helm:getHostStatuses', () => svc.getHostStatuses());
  ipcMain.handle('helm:connectHost', (_e, host: import('../shared/types').NativeHostId, workspacePath: string) =>
    svc.connectHost(host, workspacePath)
  );
  ipcMain.handle('helm:disconnectHost', (_e, host: import('../shared/types').NativeHostId) => svc.disconnectHost(host));
  ipcMain.handle('helm:verifyHost', (_e, host: import('../shared/types').NativeHostId, workspacePath: string) =>
    svc.verifyHost(host, workspacePath)
  );
  ipcMain.handle('helm:listNativeSessions', () => svc.listNativeSessions());
  ipcMain.handle('helm:listNativeTasks', (_e, projectId?: string) => svc.listNativeTasks(projectId));
  ipcMain.handle('helm:reorderAgents', (_e, projectId: string, orderedIds: string[]) =>
    svc.reorderAgents(projectId, orderedIds)
  );

  // Head AI Architecture
  ipcMain.handle('helm:getHeadState', (_e, projectId: string) => svc.getHeadState(projectId));
  ipcMain.handle('helm:setHeadAgent', (_e, projectId: string, agentId: string) =>
    svc.setHeadAgent(projectId, agentId)
  );
  ipcMain.handle('helm:sendHeadMessage', (_e, input: import('../shared/types').HeadTurnInput) =>
    svc.sendHeadMessage(input)
  );
  ipcMain.handle('helm:newHeadSession', (_e, projectId: string, title?: string) =>
    svc.newHeadSession(projectId, title)
  );

  // Supervisor AI & Cross-Agent Intelligence
  ipcMain.handle('helm:getSupervisorState', (_e, projectId: string) => svc.getSupervisorState(projectId));
  ipcMain.handle(
    'helm:configureSupervisor',
    (
      _e,
      projectId: string,
      patch: { supervisorAgentId?: string | null; supervisorMode?: import('../shared/types').SupervisorMode; maxSupervisorRounds?: number }
    ) => svc.configureSupervisor(projectId, patch)
  );
  ipcMain.handle(
    'helm:reviewWithSupervisor',
    (
      _e,
      projectId: string,
      trigger: import('../shared/types').SupervisorReport['trigger'],
      contextLevel?: import('../shared/types').ContextLevel,
      force?: boolean
    ) => svc.reviewWithSupervisor({ projectId, trigger, contextLevel, force })
  );
  ipcMain.handle(
    'helm:sendSupervisorMessage',
    (_e, projectId: string, message: string, contextLevel?: import('../shared/types').ContextLevel) =>
      svc.sendSupervisorMessage(projectId, message, contextLevel)
  );
  ipcMain.handle('helm:deliverSupervisorReportToHead', (_e, projectId: string, reportId: string) =>
    svc.deliverSupervisorReportToHead(projectId, reportId)
  );
  ipcMain.handle('helm:scanArtifacts', (_e, projectId: string, extractVideoKeyframes?: boolean) =>
    svc.scanArtifacts(projectId, extractVideoKeyframes)
  );
  ipcMain.handle('helm:runSupervisorComparison', (_e, projectId: string, taskTitle: string, simulated?: boolean) =>
    svc.runSupervisorComparison(projectId, taskTitle, simulated)
  );
}

async function runOptionalCaptureSmoke(win: BrowserWindow, svc: HelmService): Promise<void> {
  const captureDir = process.env.HELM_CAPTURE_DIR;
  if (!captureDir) return;
  fs.mkdirSync(captureDir, { recursive: true });
  const logFile = path.join(captureDir, 'capture.log');
  const mark = (msg: string) => {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    fs.appendFileSync(logFile, line, 'utf8');
    console.log(line.trim());
  };

  mark('waiting for did-finish-load');
  if (win.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      win.webContents.once('did-finish-load', done);
      setTimeout(done, 8000);
    });
  }
  await new Promise((r) => setTimeout(r, 700));
  mark('initial page loaded');

  // If no projects yet and a workspace path is provided, seed a demo project & run a real mock workflow!
  const demoWs = process.env.HELM_DEMO_WORKSPACE;
  if (demoWs && fs.existsSync(demoWs) && svc.listProjects().length === 0) {
    mark(`creating project at ${demoWs}`);
    const state = await svc.createProject({
      name: 'Helm Demo',
      workspacePath: demoWs,
      preset: 'mock-pair',
      operationMode: 'balanced',
      defaultWorkflowMode: 'sequential',
      testCommand: '',
    });
    mark('starting workflow');
    const run = await svc.startWorkflow({
      projectId: state.project.id,
      objective: 'Audit repository structure, plan a minimal refactor, and review handoff diffs',
      mode: 'sequential',
    });
    await svc.orchestrator.waitForRunIdle(run.id, 15_000);
    mark('workflow idle; sending head message');
    await svc.sendHeadMessage({
      projectId: state.project.id,
      message: 'Review repository security boundaries and delegate a specialist audit',
      mode: 'balanced',
      autoVerify: false,
    });
    mark('configuring supervisor');
    svc.configureSupervisor(state.project.id, {
      supervisorAgentId: state.agents[2].id,
      supervisorMode: 'exception_only',
    });
    svc.scanArtifacts(state.project.id, false);
    await svc.reviewWithSupervisor({
      projectId: state.project.id,
      trigger: 'on_demand',
      contextLevel: 2,
      force: true,
    });
    mark('running supervisor comparison');
    await svc.runSupervisorComparison(state.project.id, 'Regression check comparison', true);
    if (process.env.HELM_CAPTURE_GALLERY) {
      mark('running benchmark');
      await svc.runBenchmark(
        state.project.id,
        'Refactor auth helper',
        'Audit auth boundary checks and add unit coverage',
        true
      );
    }
    mark('reloading renderer');
    await win.webContents.executeJavaScript('window.location.reload()');
    await win.webContents.executeJavaScript(`new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (document.querySelector('[data-select="head-agent"]') || Date.now() - t0 > 8000) resolve(); else setTimeout(tick, 100); }; tick(); })`);
    await new Promise((r) => setTimeout(r, 400));
  }
  mark('ready to capture shots');

  // Disable transitions strictly inside headless capture so screenshots never catch mid-fade scrims.
  await win.webContents.executeJavaScript(`(() => { const s = document.createElement('style'); s.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }'; document.head.appendChild(s); })()`);

  win.webContents.on('console-message', (details) => {
    if (details.level === 'error' || details.level === 'warning') {
      console.error('[RENDERER]', details.level, details.message);
    }
  });
  const shots: Array<{ name: string; js?: string }> = process.env.HELM_CAPTURE_GALLERY
    ? [
        { name: '01-head-ai.png', js: `(() => { document.querySelector('[data-tab="head"]')?.click(); })()` },
        { name: '02-supervisor.png', js: `(() => { document.querySelector('[data-tab="supervisor"]')?.click(); })()` },
        { name: '03-workflow.png', js: `(() => { document.querySelector('[data-tab="workflow"]')?.click(); })()` },
        { name: '04-workshop-drawer.png', js: `(() => { document.querySelector('[data-tab="head"]')?.click(); document.querySelector('[data-toggle="workshop"]')?.click(); })()` },
        { name: '05-benchmarks.png', js: `(() => { document.querySelector('.workshop-scrim')?.click(); document.querySelector('[data-tab="benchmarks"]')?.click(); })()` },
        { name: '06-providers.png', js: `(() => { document.querySelector('[data-toggle="workshop"]')?.click(); setTimeout(() => { Array.from(document.querySelectorAll('aside button')).find((b) => b.textContent?.includes('AI settings'))?.click(); }, 150); })()` },
      ]
    : [
        { name: '01-supervisor.png', js: `(() => { document.querySelector('[data-tab="supervisor"]')?.click(); })()` },
        { name: '02-head-ai.png', js: `(() => { document.querySelector('[data-tab="head"]')?.click(); })()` },
      ];

  for (const shot of shots) {
    if (shot.js) {
      await win.webContents.executeJavaScript(shot.js);
      await new Promise((r) => setTimeout(r, 900));
      const domState = await win.webContents.executeJavaScript(
        `new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res({ supCls: document.querySelector('[data-tab="supervisor"]')?.className, hasSupShell: Boolean(document.querySelector('.sup-shell')), hasHeadShell: Boolean(document.querySelector('.head-shell')?.getClientRects().length) }))))`
      );
      mark(`shot ${shot.name} dom=${JSON.stringify(domState)}`);
    }
    win.webContents.invalidate();
    await new Promise((r) => setTimeout(r, 250));
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(captureDir, shot.name), image.toPNG());
    mark(`saved ${shot.name} (${image.getSize().width}x${image.getSize().height})`);
  }

  mark('shutting down');
  await svc.shutdown();
  app.quit();
}

app.whenReady().then(async () => {
  // Set strict CSP header for non-dev production builds.
  if (!process.env.VITE_DEV_SERVER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self';",
          ],
        },
      });
    });
  }

  const dataDir = process.env.HELM_DATA_DIR || app.getPath('userData');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'helm.db');

  // Share the same SQLite DB instance for the OS-backed secret vault.
  const vaultDb = new HelmDB(dbPath);
  const vault = await ElectronSecretVault.create(vaultDb);
  await initSyntax();
  service = new HelmService(dbPath, vault);

  // Close redundant handle & loopback gateway on shutdown.
  const origShutdown = service.shutdown.bind(service);
  service.shutdown = async () => {
    service?.relay.shutdown();
    if (gateway) {
      await gateway.close();
      gateway = null;
    }
    await origShutdown();
    vaultDb.close();
  };

  registerIpc(service, dataDir);

  // Start authenticated loopback BridgeGateway so external MCP hosts (Codex, Claude Code, Antigravity, etc.)
  // can delegate sub-agent tasks using DPAPI-protected keys & live UI sync without exposing raw secrets.
  if (!process.env.HELM_HEADLESS_CAPTURE) {
    gateway = new BridgeGateway(service, dataDir);
    await gateway.start();
  }
  mainWindow = createMainWindow();

  unsubEvents = service.bus.subscribe((event) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('helm:event', event);
    }
  });
  unsubState = service.bus.subscribeState((payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('helm:stateChanged', payload);
    }
  });

  if (process.env.HELM_HEADLESS_CAPTURE) {
    await runOptionalCaptureSmoke(mainWindow, service);
  }
});

app.on('window-all-closed', async () => {
  unsubEvents?.();
  unsubState?.();
  if (service) {
    await service.shutdown();
    service = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
