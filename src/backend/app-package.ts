import fs from 'node:fs';
import path from 'node:path';
import {strToU8,zipSync} from 'fflate';

export function appFiles(html:string): Record<string,string> {
  return {
    'index.html':html,
    'server.cjs':fs.readFileSync(path.join(__dirname,'site-runtime.cjs'),'utf8'),
    'package.json': JSON.stringify({name:'helm-app',private:true,engines:{node:'>=22.13'},scripts:{start:'node server.cjs'}},null,2),
    'README.txt':[
      'Your Helm app','',
      'Open index.html directly for browser storage, or use it as a static site.',
      'For a local SQLite database, run node server.cjs with Node 22.13+ in this folder.',
      'Open the private address printed in your terminal. Keep the terminal open. Press Ctrl+C to stop.',
      'No npm install is needed. Back up data.sqlite before moving or replacing this folder.',
      'The server stores up to 2 MiB per app using localStorage.getItem and setItem.',
      'Browser, standalone server and Helm data are separate. Review generated code before sharing.',
      'To publish a static site, upload only index.html. Never publish the database or private URL.',
    ].join('\n'),
    '.gitignore':'data.sqlite*\n',
  };
}
export function archiveApp(html:string){
  return zipSync(Object.fromEntries(Object.entries(appFiles(html)).map(([name,source])=>[name,strToU8(source)])));
}
