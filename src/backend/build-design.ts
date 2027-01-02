import { appearance, type Appearance } from '../shared/build';

export function styleApp(html:string,input:Appearance) {
  const {accent,radius,font,title,density,dark}=appearance.parse(input);
  const [r,g,b]=[1,3,5].map(i=>parseInt(accent.slice(i,i+2),16));
  const ink=(r*299+g*587+b*114)>150000?'#131313':'#ffffff';
  const family={system:'system-ui,sans-serif',serif:'Georgia,serif',mono:'ui-monospace,monospace'}[font];
  const pad={compact:12,normal:21,airy:30}[density];
  const script=JSON.stringify({title}).replace(/</g,'\\u003c');
  const patch=`<!--helm-design--><style>
body{font-family:${family}!important;accent-color:${accent}}
section,article,form,main>div.card{border-radius:${radius}px!important;padding:${pad}px!important}
button,input,select,textarea{border-radius:${Math.round(radius*.6)}px!important;font-family:inherit!important}
button.primary,button[type=submit],form button:not([type]),button[data-helm-test]{color:${ink}!important;background:${accent}!important;border-color:${accent}!important}
body section:first-of-type{background:color-mix(in srgb,${accent} 16%,#141414);color:white}
progress{accent-color:color-mix(in srgb,${accent} 58%,#fff)!important}
</style><script>(()=>{const c=${script};
if(c.title){document.title=c.title;const heading=document.querySelector('h1');if(heading)heading.textContent=c.title}

})();</script><!--/helm-design-->`;
  if(dark!==undefined)html=html.replace(/"dark":(?:true|false),"key":"helm-/, '"dark":'+dark+',"key":"helm-');
  const base=html.replace(/<!--helm-design-->[\s\S]*?<!--\/helm-design-->/gi,'');
  return base.replace(/(<\/body>\s*)?<\/html>\s*$/i,end=>patch+end);
}
