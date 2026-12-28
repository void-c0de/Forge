/* Titelwechsel (GSAP), gleich auf PC und Handy: Die alten Buchstaben sinken weg, die neuen steigen in der Signalfarbe auf und
   kuehlen auf die Textfarbe ab. Danach steht wieder ganz normaler Text da (Auslassungspunkte, Kopieren, Vorlesen). Dauert gut
   eine Sekunde, nur wenn sich ein Titel wirklich aendert; danach schlaeft GSAP. */
function titelWechsel(e,neu){if(!e||e.dataset.ziel===neu)return;const alt=e.textContent,still=matchMedia('(prefers-reduced-motion:reduce)').matches;if(alt===neu)return;if(still||!window.gsap){e.textContent=neu;return}
 e._tw?.kill();e.dataset.ziel=neu;e.setAttribute('aria-label',neu);const cs=getComputedStyle(e),ink=cs.color,live=getComputedStyle(document.documentElement).getPropertyValue('--live'),
 zeile=t=>{const s=document.createElement('span');s.style.cssText='grid-area:1/1;white-space:pre;display:block';for(const c of [...t].slice(0,48)){const b=document.createElement('span');b.textContent=c;b.style.display='inline-block';s.append(b)}return s},
 A=zeile(alt),B=zeile(neu),w=document.createElement('span');w.setAttribute('aria-hidden','true');w.style.cssText='display:inline-grid;overflow:hidden;vertical-align:bottom;max-width:100%';w.append(A,B);e.textContent='';e.append(w);
 /* light-dark() kann GSAP nicht mischen: einmal in eine echte Farbe wandeln */
 const p=document.createElement('i');p.style.color=live;e.append(p);const glut=getComputedStyle(p).color;p.remove();
 const n=B.children.length,takt=Math.min(.024,.5/n);
 e._tw=gsap.timeline({onComplete(){e.textContent=neu;delete e.dataset.ziel;e.removeAttribute('aria-label');e._tw=null}})
  .to(A.children,{yPercent:70,opacity:0,duration:.26,ease:'power2.in',stagger:takt/2},0)
  .fromTo(B.children,{yPercent:-85,opacity:0,color:glut},{yPercent:0,opacity:1,duration:.5,ease:'power3.out',stagger:takt},.16)
  .to(B.children,{color:ink,duration:.6,ease:'power1.inOut',stagger:takt},.5)}
/* Liste ordnet sich neu: jede Zeile gleitet von ihrem alten an ihren neuen Platz, neue Zeilen blenden ein */
function gleiten(liste,tun){if(!window.gsap||matchMedia('(prefers-reduced-motion:reduce)').matches)return tun();const vor=new Map([...liste.querySelectorAll('[data-k]')].map(e=>[e.dataset.k,e.getBoundingClientRect().top]));tun();
 for(const e of liste.querySelectorAll('[data-k]')){const y=vor.get(e.dataset.k),d=y==null?0:y-e.getBoundingClientRect().top;if(y==null)gsap.from(e,{opacity:0,y:-10,duration:.34,ease:'power3.out',clearProps:'transform,opacity'});else if(Math.abs(d)>1)gsap.from(e,{y:d,duration:.36,ease:'power3.out',clearProps:'transform'})}}
/* Titel aus eigenen Worten, nur wenn es sicher klappt; sonst ''. In der echten App macht das src/core/title.ts, danach das Modell. */
function thema(t){if(/^(moin|hi|hallo|hey|servus|na|danke|guten|test)\b/i.test(t)&&t.length<40)return'';let x=t.replace(/[?!.,].*$/s,'').trim();for(let i=0;i<5;i++)x=x.replace(/^(ok(ay)?|also|bitte|mal|jetzt|pass auf|kannst du( mir)?|könntest du( mir)?|bau( mir)?|mach( mir)?|ich (will|möchte|brauche|hätte gern)|schreib( mir)?|dass|das|den|die|der|ein(e|en|er)?|ne|n)\s+/i,'');const w=x.split(/\s+/).slice(0,5);while(w.length>1&&/^(und|oder|wo|was|wie|mit|für|in|im|am|auf|von|der|die|das|den|dem|ein|eine|einen|ich|du|man|mal|wenn|zum|zur)$/i.test(w[w.length-1]))w.pop();x=w.join(' ').replace(/\b(mein|meine|meinen|meiner|einen?|eine[rm]?) /gi,'').replace(/ (bauen|machen|schreiben|erstellen|programmieren|basteln|entwickeln|haben)$/i,'').replace(/^(.*\b(?:für|mit|über|zum|zur) (?:\S+ )?)(\S)(\S*)$/i,(m,v,c,r)=>v+c.toUpperCase()+r);return x.length<3?'':x[0].toUpperCase()+x.slice(1)}
