import {defaultLook} from '@shared/build';

// Downsample in memory. No file path or original image is sent to an assistant.
export async function readReference(file:File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>8*1024*1024) throw Error('Choose a PNG, JPEG or WebP under 8 MB.');
  const bitmap=await createImageBitmap(file,{resizeWidth:96,resizeHeight:80});
  const canvas=document.createElement('canvas');
  canvas.width=96;canvas.height=80;
  const ctx=canvas.getContext('2d')!;
  ctx.drawImage(bitmap,0,0);bitmap.close();
  const data=ctx.getImageData(0,0,96,80).data;
  const buckets=new Map<number,number>();
  let light=0,n=0;
  const columns=Array(96).fill(0),rows=Array(80).fill(0);
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]<128)continue;
    const [r,g,b]=data.subarray(i,i+3);
    const y=(r*3+g*6+b)/10;
    light+=y;n++;
    columns[(i/4)%96]+=y/80;rows[Math.floor(i/384)]+=y/96;
    if(Math.max(r,g,b)-Math.min(r,g,b)<36||y<60||y>225)continue;
    const key=((r&240)<<16)+((g&240)<<8)+(b&240)+0x080808;
    buckets.set(key,1+(buckets.get(key)??0));
  }
  if(!n)throw Error('The reference is transparent.');
  const primary=[...buckets].sort((a,b)=>b[1]-a[1])[0]?.[0];
  const accent=primary?'#'+primary.toString(16).padStart(6,'0'):defaultLook.accent;
  const dark=light/n<128;
  const edge=(arr:number[])=>arr.some((v,i)=>i>=5&&i<30&&Math.abs(v-arr[i-1])>23);
  const layout=edge(columns)?'left sidebar':edge(rows)?'top navigation':'centered content';
  return {design:{...defaultLook,accent,dark},layout,description:'Visual reference: '+(dark?'dark':'light')+', accent '+accent+', '+layout+'.'};
}
