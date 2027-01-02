'use strict';
// Also shipped verbatim with each build. No package downloads or user-supplied server code.
const {createServer} = require('node:http');
const {randomBytes} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

function installStorage() {
  let revision = 0;
  let values = new Map();
  function transfer(method, body) {
    const xhr = new XMLHttpRequest();
    xhr.open(method, './data', false);
    xhr.setRequestHeader('X-Helm-Store','1');
    xhr.send(body);
    if (xhr.status !== 200) {
      const notice = document.createElement('p');
      notice.style.cssText='position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#842d37;color:white;padding:12px;text-align:center';
      notice.textContent=xhr.status===409 ? 'Another tab saved changes. Reload before editing.' : 'Database unavailable. Your latest changes were not saved.';
      document.documentElement.append(notice);
      throw Error(notice.textContent);
    }
    return JSON.parse(xhr.responseText);
  }
  const snapshot = transfer('GET');
  revision = snapshot.version;
  values = new Map(snapshot.entries);
  function commit(next) {
    revision = transfer('PUT',JSON.stringify({version:revision,entries:[...next]})).version;
    values=next;
  }
  const storage = {
    get length(){return values.size;},
    key(i){return Array.from(values.keys())[i] ?? null;},
    getItem(k){return values.get(String(k)) ?? null;},
    setItem(k,v){commit(new Map(values).set(String(k),String(v)));},
    removeItem(k){const next=new Map(values); next.delete(String(k)); commit(next);},
    clear(){commit(new Map());},
  };
  Object.defineProperty(window,'localStorage',{value:storage});
}

async function startSite(html,file) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS store (id INTEGER PRIMARY KEY, version INTEGER, entries TEXT);' +
    "INSERT OR IGNORE INTO store VALUES (1,0,'[]')");
  const read = db.prepare('SELECT version, entries FROM store WHERE id=1');
  const write = db.prepare('UPDATE store SET version=version+1, entries=? WHERE id=1 AND version=?');
  const route='/'+randomBytes(24).toString('hex')+'/';
  const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; connect-src 'self'";
  const page=html.replace(/<head>/i,()=>'<head><script>('+installStorage.toString()+')()</script>')
    .replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/i,'');
  let host='';
  const server=createServer(async(req,res)=>{
    const reply=(status,body='',type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'Content-Security-Policy':policy+"; frame-ancestors 'none'",'Referrer-Policy':'no-referrer',
        'X-Content-Type-Options':'nosniff','X-DNS-Prefetch-Control':'off'});
      res.end(body);
    };
    if (req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host)) return reply(403);
    if (req.url===route && req.method==='GET') return reply(200,page,'text/html');
    if (req.url!==route+'data' || req.headers['x-helm-store']!=='1') return reply(404);
    try {
      if(req.method==='GET'){
        const row=read.get();
        return reply(200,JSON.stringify({version:row.version,entries:JSON.parse(row.entries)}));
      }
      if(req.method!=='PUT') return reply(405);
      const chunks=[];
      let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>2097152) return reply(413);
        chunks.push(chunk);
      }
      const {version,entries}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(!Number.isSafeInteger(version)||!Array.isArray(entries)||entries.length>4096||
        !entries.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(v=>typeof v==='string'))) return reply(400);
      if(!write.run(JSON.stringify(entries),version).changes) return reply(409);
      reply(200,JSON.stringify({version:version+1}));
    } catch {reply(400);}
  });
  let dbClosed = false;
  function closeDb() {
    if (dbClosed) return;
    dbClosed = true;
    db.close();
  }
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  }).catch(err=>{closeDb();throw err;});
  host='127.0.0.1:'+server.address().port;
  let stopping = null;
  function stop() {
    if (stopping) return stopping;
    stopping = new Promise((resolve, reject) => {
      server.close((err) => {
        try {
          closeDb();
        } catch (dbErr) {
          return reject(err || dbErr);
        }
        if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') return reject(err);
        resolve();
      });
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
    });
    return stopping;
  }
  return {url:'http://'+host+route,stop};
}
module.exports={startSite};
if(require.main===module){
  startSite(fs.readFileSync(path.join(__dirname,'index.html'),'utf8'),path.join(__dirname,'data.sqlite'))
    .then(site=>console.log('Open this private local URL in your browser\n'+site.url));
}
