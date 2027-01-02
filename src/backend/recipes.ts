import { fieldsFrom, type Recipe } from '../shared/build';

const styles = `<style>
*{box-sizing:border-box}
body{--paper:#f7f7f7;--ink:#151515;--line:#dedede;--muted:#646464;--card:#fff;--accent:#232323;--tint:#ededed;margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
body.dark{color-scheme:dark;--paper:#151515;--ink:#f6f6f6;--card:#1f1f1f;--line:#373737;--muted:#aaaaaa;--accent:#f5f5f5;--tint:#303030}
main{width:min(1060px,94%);margin:36px auto}header,.row,.tools,section,form,.split{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,.split{justify-content:space-between}header{margin:0 0 30px}h1,h2,p{margin:0}h1{font-size:clamp(24px,4vw,36px);letter-spacing:-1.4px}h2{font-size:18px}
small,label,p{font-size:13px;color:var(--muted)}label{display:grid;gap:6px}button,input,select{font:inherit;color:inherit;border:1px solid var(--line);border-radius:10px;background:var(--card);padding:10px 12px;min-width:0;max-width:100%}
button{cursor:pointer;font-weight:600}button:hover{border-color:var(--accent);color:var(--accent)}
.primary,.primary:hover{background:var(--accent);border-color:var(--accent);color:var(--paper)}
section,form,article{border:1px solid var(--line);border-radius:13px;background:var(--card);padding:22px;margin:16px 0}
section{background:#222222;color:white;padding:28px;gap:26px}section small{color:#c2c2c2}
#total{font-size:clamp(27px,4vw,44px);font-weight:600;letter-spacing:-1px;overflow-wrap:anywhere}
.grow{flex:1 1 210px;min-width:0}#chart{flex:1 1 280px;display:grid;gap:9px;font-size:13px}progress{width:100%;height:8px;accent-color:#f5f5f5;display:block;margin-top:4px}
form{align-items:end}form input[type=number]{width:118px}.row{border-top:1px solid var(--line);padding:14px 0}.row strong{display:block;overflow-wrap:anywhere}.row button{font-size:13px;padding:6px 10px}.finished strong{text-decoration:line-through;color:var(--muted)}
.tools{margin:0 0 20px}.tools input{flex:1;min-width:135px}.badge{border-radius:20px;color:var(--accent);background:var(--tint);padding:5px 12px;font-size:13px}
#empty{text-align:center;padding:32px 0}#notice{color:var(--accent);text-align:center}
@media(max-width:600px){main{margin:16px auto}form,article,section{padding:16px}form label{flex:1 1 120px}.row .grow{flex-basis:70%}}
</style>`;

// The only prompt-derived values in executable markup are JSON strings.
export function compileRecipe(kind: Recipe, prompt: string, id: string): string {
  const money = kind === 'expenses';
  const name = prompt.match(/\b(?:called|named)\s+["“']?([\p{L}\p{N} _-]{1,42}?)(?=["”',.!]|\s+(?:in|with|for|using|and)\b|$)/iu)?.[1]?.trim();
  const config = {
    name: name || (money ? 'Pocket Ledger' : 'Daylist'),
    currency: prompt.match(/\b(INR|USD|GBP|EUR|CAD|AUD|JPY)\b/i)?.[1].toUpperCase()
      ?? (/₹|rupees/i.test(prompt) ? 'INR' : /€|euros/i.test(prompt) ? 'EUR' : /£/.test(prompt) ? 'GBP' : 'USD'),
    dark: /\bdark\b/i.test(prompt), key: 'helm-' + id,
  };
  if (kind==='records') return recordsPage(prompt,name || 'My records',id);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>My tracker</title>
${styles}</head>
<body><main>
<header><h1 id="title"></h1><div class="split"><button id="export">Export CSV</button><button id="theme">Dark mode</button></div></header>
<section><div class="grow"><small>${money ? 'Total spent' : 'Tasks completed'} · all entries</small><div id="total"></div><small id="count"></small></div><div id="chart"></div></section>
<form id="entry">
<label class="grow">${money ? 'Description' : 'Task'}<input id="name" required maxlength="96" placeholder="${money ? 'e.g. Groceries' : 'What needs doing?'}"></label>
${money ? '<label>Amount<input type="number" id="amount" required step="0.01" min="0.01" max="999999999"></label>' : ''}
<label>${money ? 'Category' : 'Priority'}<select id="group"></select></label>
<label>${money ? 'Date' : 'Due date'}<input type="date" required id="date"></label>
<button class="primary" id="submit">Add ${money ? 'expense' : 'task'}</button><button type="button" id="cancel" hidden>Cancel</button>
</form>
<article><div class="tools"><h2 class="grow">${money ? 'Transactions' : 'My tasks'}</h2><input type="search" id="search" placeholder="Search" aria-label="Search"><select aria-label="Filter" id="filter"><option>All</option></select></div>
<div id="rows"></div><p id="empty">Add your first ${money ? 'expense' : 'task'} above.</p></article>
<p id="notice" role="status">Saved on this device in this browser.</p></main>
<script>
'use strict';
const config=${JSON.stringify(config).replace(/</g, '\\u003c')};
const money=${money}, $=id=>document.getElementById(id);
const groups=money?['Food','Travel','Home','Shopping','Health','Other']:['Normal','High','Low'];
const format=new Intl.NumberFormat(undefined,{style:'currency',currency:config.currency});
const value=n=>money?format.format(n/100):String(n);
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
document.title=$('title').textContent=config.name;
let items=[],editing=null,dark=config.dark;
const warn=()=>$('notice').textContent='Storage unavailable. Export CSV before closing this page.';
try{const saved=JSON.parse(localStorage.getItem(config.key));if(saved){items=saved.items;dark=saved.dark}}catch{warn()}
function save(){try{localStorage.setItem(config.key,JSON.stringify({items,dark}))}catch{warn()}render()}
for(const g of groups)$('group').add(new Option(g));
for(const g of money?groups:['Open','Done',...groups])$('filter').add(new Option(g));
const button=(text,fn)=>{const b=document.createElement('button');b.textContent=text;b.onclick=fn;return b};
function reset(){
 editing=null;$('entry').reset();$('date').value=today();$('submit').textContent=money?'Add expense':'Add task';$('cancel').hidden=true;
}
$('cancel').onclick=reset;
$('entry').onsubmit=e=>{
 e.preventDefault();
 const name=$('name').value.trim();if(!name){$('name').focus();return}
 const entry={name,date:$('date').value,group:$('group').value,amount:money?Math.round(Number($('amount').value)*100):1};
 if(editing)Object.assign(editing,entry);else items.unshift({...entry,done:false});
 reset();$('filter').value='All';$('search').value='';save();
};
$('theme').onclick=()=>{dark=!dark;save()};
$('filter').onchange=$('search').oninput=render;
function render(){
 document.body.classList.toggle('dark',dark);$('theme').textContent=dark?'Light mode':'Dark mode';
 const total=items.reduce((s,i)=>s+i.amount,0), done=items.filter(i=>i.done).length;
 $('total').textContent=money?value(total):done+' / '+items.length;
 $('count').textContent=money?items.length+' transactions':(items.length-done)+' open';
 $('chart').replaceChildren();
 for(const group of money?groups:['Open','Done']){
  const n=items.filter(i=>money?i.group===group:i.done===(group==='Done')).reduce((s,i)=>s+i.amount,0);
  if(!n)continue;
  const el=document.createElement('div'),bar=document.createElement('progress');
  el.textContent=group+' · '+value(n);bar.max=total;bar.value=n;el.append(bar);$('chart').append(el);
 }
 const f=$('filter').value,q=$('search').value.toLowerCase();
 $('rows').replaceChildren();
 for(const i of items){
  if(!i.name.toLowerCase().includes(q)||!(f==='All'||i.group===f||(!money&&f===(i.done?'Done':'Open'))))continue;
  const row=document.createElement('div'),info=document.createElement('div'),name=document.createElement('strong'),date=document.createElement('small'),badge=document.createElement('span');
  row.className='row'+(i.done?' finished':'');info.className='grow';badge.className='badge';
  name.textContent=i.name;date.textContent=i.date;badge.textContent=i.group;info.append(name,date);
  row.append(info,badge);
  if(money)row.append(value(i.amount));else row.append(button(i.done?'Reopen':'Complete',()=>{i.done=!i.done;save()}));
  row.append(button('Edit',()=>{editing=i;$('name').value=i.name;$('date').value=i.date;$('group').value=i.group;
   if(money)$('amount').value=i.amount/100;$('cancel').hidden=false;$('submit').textContent='Save';$('name').focus()}),
   button('Delete',()=>{items=items.filter(x=>x!==i);if(editing===i)reset();save()}));
  $('rows').append(row);
 }
 $('empty').hidden=!!$('rows').childElementCount;
 $('empty').textContent=items.length?'No matches.':'Add your first '+(money?'expense':'task')+' above.';
}
$('export').onclick=()=>{
 const rows=[money?['Description','Date','Category',config.currency]:['Task','Due','Priority','Status'],...items.map(i=>[i.name,i.date,i.group,money?(i.amount/100).toFixed(2):i.done?'Done':'Open'])];
 const quote=v=>'"'+(/^[\\s]*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
 const a=document.createElement('a');a.download=money?'expenses.csv':'tasks.csv';
 a.href=URL.createObjectURL(new Blob([rows.map(r=>r.map(quote).join(',')).join('\\r\\n')],{type:'text/csv'}));
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
reset();render();
</script></body></html>`;
}

// A record app compiles a small, explicit field list rather than guessing a schema.
function recordsPage(prompt:string, name:string, id:string) {
  const fields=fieldsFrom(prompt);
  if (!fields.length) throw new Error('Specify 2–10 unique field names.');
  const config=JSON.stringify({name,fields,dark:/\bdark\b/i.test(prompt),key:'helm-'+id}).replace(/</g,'\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Records</title>
${styles}
<style>
form label {flex:1 1 180px;min-width:0}
.row dl {margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(116px,1fr));gap:10px}
dt {color:var(--muted);font-size:12px}dd {margin:3px 0;overflow-wrap:anywhere}
</style></head><body>
<main>
<header><h1 id="title"></h1><div class="split"><button id="export">Export CSV</button><button id="theme">Dark mode</button></div></header>
<section><div class="grow"><small>Saved records</small><div id="total"></div></div><div id="chart"></div></section>
<form id="entry">
<button id="submit" class="primary">Add record</button><button type="button" id="cancel" hidden>Cancel</button>
</form>
<article><div class="tools"><h2 class="grow">Records</h2>
<input id="search" type="search" placeholder="Search all fields" aria-label="Search all fields">
<select id="sort" aria-label="Sort by"><option value="-1">Newest first</option></select>
</div>
<div id="rows"></div><p id="empty">Add your first record above.</p></article>
<p id="notice" role="status">Saved on this device in this browser.</p></main>
<script>
'use strict';
const {name:appName,key,fields,dark:initial}=${config}, $=id=>document.getElementById(id);
document.title=$('title').textContent=appName;
const inputs=fields.map((field,i)=>{
 const label=document.createElement('label'),input=document.createElement('input');
 input.type=!i?'text':/\\b(qty|quantity|price|amount|stock|count|cost|units|score|rating|age|hours|number of)\\b/i.test(field)?'number':
 /\\bdate\\b/i.test(field)?'date':/e-?mail/i.test(field)?'email':'text';
 input.step='any';input.maxLength=240;input.required=i===0;input.id=i?'field'+i:'name';
 label.textContent=field;label.append(input);$('entry').insertBefore(label,$('submit'));
 $('sort').add(new Option('Sort by '+field,String(i)));return input;
});
let items=[],editing=null,dark=initial;
const warn=()=>$('notice').textContent='Storage unavailable. Export CSV before closing this page.';
try{const saved=JSON.parse(localStorage.getItem(key));if(saved){items=saved.items;dark=saved.dark}}catch{warn()}
function save(){try{localStorage.setItem(key,JSON.stringify({items,dark}))}catch{warn()}render()}
function reset(){editing=null;$('entry').reset();$('cancel').hidden=true;$('submit').textContent='Add record'}
$('cancel').onclick=reset;
$('entry').onsubmit=e=>{
 e.preventDefault();const values=inputs.map(input=>input.value.trim());
 if(!values[0]){inputs[0].focus();return}
 if(editing)items[items.indexOf(editing)]=values;else items.unshift(values);
 reset();$('search').value='';save();
};
$('theme').onclick=()=>{dark=!dark;save()};
$('search').oninput=$('sort').onchange=render;
const button=(text,fn)=>{const b=document.createElement('button');b.textContent=text;b.onclick=fn;return b};
function render(){
 document.body.classList.toggle('dark',dark);$('theme').textContent=dark?'Light mode':'Dark mode';
 $('total').textContent=items.length;$('chart').replaceChildren();
 inputs.forEach((input,i)=>{
  if(input.type!=='number'||!items.length)return;
  const label=document.createElement('div');
  label.textContent='Total '+fields[i]+' · '+items.reduce((s,row)=>s+Number(row[i]),0).toLocaleString();
  $('chart').append(label);
 });
 const q=$('search').value.toLowerCase(),s=Number($('sort').value);
 const rows=items.filter(row=>row.some(field=>field.toLowerCase().includes(q)));
 if(s>=0)rows.sort((a,b)=>inputs[s].type==='number'?Number(a[s])-Number(b[s]):a[s].localeCompare(b[s],undefined,{numeric:true}));
 $('rows').replaceChildren();
 for(const record of rows){
  const row=document.createElement('div'),data=document.createElement('dl');
  row.className='row';data.className='grow';
  fields.forEach((field,i)=>{
   const pair=document.createElement('div'),k=document.createElement('dt'),v=document.createElement('dd'),value=document.createElement(i?'span':'strong');
   k.textContent=field;value.textContent=record[i]||'—';v.append(value);pair.append(k,v);data.append(pair);
  });
  row.append(data,button('Edit',()=>{
   editing=record;inputs.forEach((input,i)=>input.value=record[i]);$('cancel').hidden=false;$('submit').textContent='Save';inputs[0].focus();
  }),button('Delete',()=>{items=items.filter(x=>x!==record);if(editing===record)reset();save()}));
  $('rows').append(row);
 }
 $('empty').hidden=!!rows.length;$('empty').textContent=items.length?'No matches.':'Add your first record above.';
}
$('export').onclick=()=>{
 const quote=v=>'"'+(/^\\s*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
 const a=document.createElement('a');a.download='records.csv';
 a.href=URL.createObjectURL(new Blob([[fields,...items].map(r=>r.map(quote).join(',')).join('\\r\\n')],{type:'text/csv'}));
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
render();
</script></body></html>`;
}
