import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron';
import { join } from 'node:path';
import type { EvolveStore } from '../backend/evolve';
import { checkPassword, readBackup, runDaily, saveBackup } from '../backend/evolve-backup';
import type { BackupAction, KnowledgeInput } from '../shared/evolve';

async function secureStorage() {
  return await safeStorage.isAsyncEncryptionAvailable().catch(()=>false) && (process.platform !== 'linux' ||
    !['basic_text','unknown'].includes(safeStorage.getSelectedStorageBackend()));
}

export function registerEvolve(store: EvolveStore, window: () => BrowserWindow | null) {
  let busy = false;
  async function exclusive<T>(work: () => Promise<T>) {
    if (busy) throw new Error('A backup is running. Try again shortly.');
    busy = true;
    try { return await work(); } finally { busy = false; }
  }
  function tick() {
    if (busy) return;
    void exclusive(() => runDaily(store, async secret => {
      if (!(await secureStorage())) throw new Error('Unlock your system keychain.');
      return (await safeStorage.decryptStringAsync(Buffer.from(secret,'base64'))).result;
    })).catch(()=>console.warn('Evolve could not check scheduled backups.'));
  }
  const interval = setInterval(tick, 15*60_000);
  app.once('before-quit',()=>clearInterval(interval));
  tick();
  ipcMain.handle('helm:library', async (_e,id:string,q:string,offset:number) =>
    ({...store.page(id,q,offset), canSchedule:await secureStorage()}));
  ipcMain.handle('helm:saveKnowledge', (_e,id:string,note:KnowledgeInput,key?:string)=>store.save(id,note,key));
  ipcMain.handle('helm:removeKnowledge', (_e,id:string,key:string)=>store.remove(id,key));
  ipcMain.handle('helm:knowledgeBackup', (event,id:string,action:BackupAction,password:string) => exclusive(async () => {
    const win = window();
    if (!win || win.webContents !== event.sender) throw new Error('Open Helm to manage backups.');
    const state = store.settings(id);
    if (action === 'disable') {
      store.disable(id);
      return 'Daily backups stopped. Existing files were kept.';
    }
    checkPassword(password);
    if (action === 'save' || action === 'daily') {
      if (action === 'daily' && !(await secureStorage())) throw new Error('A secure OS keychain is required for daily backups.');
      const pick = await dialog.showOpenDialog(win,{
        title:'Choose a folder for encrypted Evolve backups',defaultPath:state.folder ?? app.getPath('documents'),
        properties:['openDirectory','createDirectory'],
      });
      if (pick.canceled || !pick.filePaths[0]) return null;
      const secret = action === 'daily' ? (await safeStorage.encryptStringAsync(password)).toString('base64') : undefined;
      const name = await saveBackup(store,id,pick.filePaths[0],password,secret);
      return 'Verified and saved to '+join(pick.filePaths[0],name);
    }
    if (action !== 'restore' && action !== 'verify') throw new Error('Unknown backup action.');
    const pick = await dialog.showOpenDialog(win,{
      title:'Choose an Evolve backup',defaultPath:state.folder ?? app.getPath('documents'),
      properties:['openFile'],filters:[{name:'Evolve backup',extensions:['helmevolve']}],
    });
    if (pick.canceled || !pick.filePaths[0]) return null;
    const data = await readBackup(pick.filePaths[0],password);
    const revCount = data.version === 2 ? data.skillRevisions.length : 0;
    const revLabel = revCount ? ' · '+revCount+(revCount===1?' skill revision':' skill revisions') : '';
    const summary = data.project+' · '+data.entries.length+(data.entries.length===1?' entry':' entries')+revLabel+' · '+new Date(data.created).toLocaleString();
    if (action === 'verify') return 'Verified (v'+data.version+') — '+summary;
    const confirm = await dialog.showMessageBox(win,{
      type:'question',message:'Merge into '+store.projectName(id)+'?',
      detail:summary+'\n\nExisting entries stay in place. Exact duplicates are skipped. Ratings and sharing grants are never restored.',
      buttons:['Cancel','Merge entries'],cancelId:0,defaultId:0,
    });
    if (confirm.response !== 1) return null;
    const count = store.merge(id,data);
    return 'Added '+count+(count===1?' entry. Skipped ':' entries. Skipped ')+(data.entries.length-count)+' duplicates.';
  }));
}
