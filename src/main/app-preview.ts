import { BrowserWindow, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { appPolicy } from '../backend/app-builder';
import type { AppBuild, Recipe } from '../shared/build';

const origin = 'https://helm-app.invalid/';
const previews = new Map<string,BrowserWindow>();

// No file: access, preload, IPC bridge, or shared cookies. Serve exactly one in-memory document.
function createWindow(html:string, info?:AppBuild) {
  const ses = session.fromPartition(info ? 'persist:helm-app-' + info.id : 'check-' + randomUUID(), {cache:false});
  ses.setPermissionCheckHandler(()=>false);
  ses.setPermissionRequestHandler((_contents,_permission,respond)=>respond(false));
  ses.setDevicePermissionHandler(()=>false);
  ses.webRequest.onBeforeRequest((req,respond)=>{
    const local = req.url === origin && req.resourceType === 'mainFrame';
    const csv = !!info?.recipe && req.url.startsWith('blob:'+origin);
    respond({cancel:!(local || csv || req.url.startsWith('data:'))});
  });
  ses.protocol.handle('https',req => req.url === origin && req.method === 'GET'
    ? new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':appPolicy,
      'X-DNS-Prefetch-Control':'off','Cache-Control':'no-store'}})
    : new Response(null,{status:403}));
  const win = new BrowserWindow({
    width:1120,height:820, show:false,autoHideMenuBar:true,title:'Helm preview',
    webPreferences:{session:ses, sandbox:true, contextIsolation:true, nodeIntegration:false,
      webSecurity:true,disableDialogs:true,devTools:false,backgroundThrottling:false,webviewTag:false},
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>e.preventDefault());
  wc.on('will-attach-webview',e=>e.preventDefault());
  wc.on('page-title-updated',e=>e.preventDefault());
  const download = (event:Electron.Event, item:Electron.DownloadItem) => {
    if (!info?.recipe || !item.getURL().startsWith('blob:'+origin) || !/^(expenses|tasks|records)\.csv$/.test(item.getFilename()))
      event.preventDefault();
  };
  ses.on('will-download',download);
  win.once('closed',()=>{
    ses.protocol.unhandle('https');
    ses.removeListener('will-download',download);
    if (info) previews.delete(info.id);
    else void ses.clearStorageData();
  });
  return win;
}

export async function previewApp(html:string, info:AppBuild) {
  const existing = previews.get(info.id);
  if (existing) return existing.focus();
  const win = createWindow(html,info);
  previews.set(info.id,win);
  try {
    await win.loadURL(origin);
    win.show();
  } catch (e) { win.destroy(); throw e; }
}

export async function checkApp(html:string, recipe?:Recipe) {
  const win = createWindow(html);
  const wc = win.webContents;
  let failure = '';
  wc.on('console-message',details=>{
    if (details.level==='error' && !failure) failure = details.message.slice(0,180);
  });
  const evaluate = (code:string) => wc.executeJavaScriptInIsolatedWorld(999,[{code}]);
  async function test() {
    await win.loadURL(origin);
    await new Promise(resolve=>setTimeout(resolve,350));
    const visible = await evaluate(`(()=>{
      const visible = e => e.checkVisibility({opacityProperty:true,visibilityProperty:true}) && e.offsetWidth>0 && e.offsetHeight>0;
      return !!document.body && [...document.querySelectorAll('button,input,select,textarea,canvas,[role=button],[contenteditable],a[href]')].some(visible);
    })()`);
    if (failure) throw new Error('Startup error: '+failure);
    if (!visible) throw new Error('No visible interactive controls found.');
    const checks = ['Opened successfully','Visible controls','No startup errors'];
    if (recipe) {
      await evaluate(`(()=>{
        document.querySelector('#name').value='Helm check';
        const amount=document.querySelector('#amount');
        if(amount) amount.value='12.50';
        document.querySelector('#submit').click();
      })()`);
      await win.loadURL(origin);
      if (!await evaluate("document.querySelector('#rows strong')?.textContent==='Helm check'"))
        throw new Error('Entry did not survive reload.');
      await evaluate("document.querySelector('#rows button:last-child').click()");
      if (await evaluate("!!document.querySelector('#rows .row')")) throw new Error('Delete failed.');
      checks.push('Added entry','Survived reload','Deleted entry');
    } else {
      // Only try a control explicitly marked by the generated app in this disposable session.
      const changed = await evaluate(`(async()=>{
        const control=document.querySelector('button[data-helm-test]');
        if(!control) return null;
        if(control.disabled || !control.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false;
        const before=document.body.innerText;
        control.click();
        await new Promise(resolve=>setTimeout(resolve,400));
        return !!document.body.innerText.trim() && before!==document.body.innerText;
      })()`);
      if (changed===false) throw new Error('The marked test button did not change visible text.');
      if (changed) checks.push('Button changed visible text');
    }
    if (failure) throw new Error('Runtime error: '+failure);
    return checks;
  }
  let timer:ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([test(),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('Preview timed out.')),8000);
    })]);
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
}

// Return pixels only. The project renderer never hosts generated HTML.
export async function renderBuild(html:string,phone:boolean) {
  const win=createWindow(html);
  win.setContentSize(phone?390:1100,phone?800:760);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([(async()=>{
      await win.loadURL(origin);
      await new Promise(resolve=>setTimeout(resolve,220));
      const image=await win.webContents.capturePage();
      if(image.isEmpty()) throw Error('Empty preview.');
      return image.resize({width:phone?390:940}).toDataURL();
    })(),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Preview timed out.')),6000);
    })]);
  } finally {
    clearTimeout(timer);
    if(!win.isDestroyed())win.destroy();
  }
}

export async function previewDraft(html:string,phone:boolean) {
  const win=createWindow(html);
  if(phone)win.setContentSize(390,760);
  try{
    await win.loadURL(origin);
    win.setTitle('Design preview · temporary data');
    win.show();
  }catch(e){win.destroy();throw e;}
}
