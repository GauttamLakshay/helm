import { startSite } from '../src/backend/site-runtime.cjs';
import { styleApp } from '../src/backend/build-design';
import { defaultLook } from '../src/shared/build';
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkApp, previewApp } from '../src/main/app-preview';
import { prepareHtml } from '../src/backend/app-builder';
import { compileRecipe } from '../src/backend/recipes';

app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  for (const type of ['tasks','expenses','records'] as const) {
    const html = prepareHtml(compileRecipe(type,type==='records'?'dark with fields Name, Quantity, Price':'dark INR',randomUUID()));
    const checks = await checkApp(html,type);
    assert.equal(checks.length,6);
    console.log(type,checks);
  }
  const styled=styleApp(prepareHtml(compileRecipe('expenses','Expense tracker',randomUUID())),{
    ...defaultLook,title:'Daily spending',dark:true,accent:'#104978',
  });
  const server=await startSite(styled,':memory:');
  const client=new BrowserWindow({show:false,webPreferences:{sandbox:true,partition:'deployment-test'}});
  try{
    await client.loadURL(server.url);
    const run=(code:string)=>client.webContents.executeJavaScript(code);
    assert.equal(await run('document.title'),'Daily spending');
    assert.equal(await run("document.body.classList.contains('dark')"),true);
    await run("document.querySelector('#name').value='Lunch';document.querySelector('#amount').value='120';document.querySelector('#submit').click()");
    const state=await fetch(server.url+'data',{headers:{'X-Helm-Store':'1'}});
    assert.match(await state.text(),/Lunch/);
    await client.loadURL(server.url);
    assert.equal(await run("document.querySelector('#rows strong').textContent"),'Lunch');
    console.log('Design, SQLite write and reload OK');
  }finally{client.destroy();await server.stop();}
  const fixture = (code:string)=>prepareHtml('<html><head></head><body><button>Test</button><script>'+code+'</script></body></html>');
  const button = fixture('document.querySelector("button").onclick=e=>e.target.textContent="Done"').replace('<button>','<button data-helm-test>');
  assert.ok((await checkApp(button)).includes('Button changed visible text'));
  await assert.rejects(checkApp(fixture('void 0').replace('<button>','<button data-helm-test>')),/did not change/);
  await assert.rejects(checkApp(fixture('throw Error("oops")')),/oops/);
  await assert.rejects(checkApp(fixture('document.body.innerHTML=""')),/visible/);
  await assert.rejects(checkApp(fixture('fetch("https://example.invalid")')),/Startup error/);
  const info = {id:randomUUID(),calls:1,createdAt:'',engine:'fixture',checks:[],digest:'',folder:''};
  for (let i=0;i<2;i++) {
    await previewApp(fixture('localStorage.x=1+Number(localStorage.x||0)'),info);
    const win=BrowserWindow.getAllWindows()[0];
    assert.deepEqual(await win.webContents.executeJavaScript('[typeof window.helm,typeof require,localStorage.x]'),
      ['undefined','undefined',String(i+1)]);
    win.destroy();
  }
  console.log('Preview isolation, errors, persistence OK');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
