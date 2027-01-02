{
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone=o=>JSON.parse(JSON.stringify(o));
let D=null, AT={}, CAT={}, EDITS={}, db=null, renderTierBtns=null;
// The art and the piece data are on the server only (see README): the page gets them from this folder.
const ART='/battle-art/workshop/';
const SND_DIR=ART;
let SECTS={}, SKILLS={}, fromDb=false;
const IMG={};
let EAST={};
// pieces packed together (beasts, trees) name their shared picture in a.src and their place in it (a.x0, a.y0); it is loaded once
// a picture that could not be downloaded is asked for again a few seconds later (its piece would stay invisible until a reload)
function again(im,C,k){ im.addEventListener('error',()=>setTimeout(()=>{ if(C[k]===im) delete C[k]; },3000),{once:true}); return im; }
const IMGS={}; function srcImg(u){ if(!IMGS[u]){ const im=new Image(); im._ok=false; again(im,IMGS,u); im.src=ART+u; IMGS[u]=im; im._p=(im.decode?im.decode():new Promise((r,j)=>{im.onload=r;im.onerror=j;})).then(()=>{im._ok=true;},()=>{}); } return IMGS[u]; }
function img(id){ if(!IMG[id]){ if(AT[id]&&AT[id].src){ return srcImg(AT[id].src); } const im=again(new Image(),IMG,id); im.src=(AT[id]&&AT[id].dax&&EAST[id])||(ART+'a/'+id+'.webp'); IMG[id]=im; if(im.decode) im.decode().catch(()=>{});} return IMG[id]; }
// Full direction sheets (a/<id>.webp) are big; small right-facing copies come inline from east.json. Full sheets are big: load them only when a piece really needs a view other than right-facing, and decode
// them off the main thread before first use. Thumbnails and the right-facing view use the small a/ image.
const IMGD={}; function imgD(id){ if(AT[id]&&AT[id].src) return srcImg(AT[id].src); if(!IMGD[id]){ const im=new Image(); im._ok=false; again(im,IMGD,id); im.src=ART+'a/'+id+'.webp'; IMGD[id]=im; im._p=(im.decode?im.decode():new Promise((r,j)=>{im.onload=r;im.onerror=j;})).then(()=>{im._ok=true;},()=>{}); } return IMGD[id]; }
function preloadDirs(layers){ const walk=a=>(a||[]).forEach(L=>{ if(!L) return; if(L.p&&AT[L.p]&&AT[L.p].dax) imgD(L.p); walk(L.hit); }); walk(layers); }
const KINDS=['projectile','sky-drop','impact','field','mark','cast/aura','effect','beast','npc','tree','decor'];
const FORMS={0:'fan',1:'line',2:'scatter',3:'ring',6:'at target',7:'at caster',12:'trigger'};
const TYPES=['attack','buff','debuff','passive','combo','beast'];
const ELEMS=['Kim','Mộc','Thủy','Hỏa','Thổ'];
const FAM={gold:'#e8b23a',orange:'#ff9a3c',red:'#ff4a3a',green:'#5fd38a',cyan:'#7fe4ff',blue:'#8fb8ff',purple:'#b77dff',pink:'#ff8fc8',white:'#f2efe6'};

// ---------- sound ----------
const AUD={ctx:null,buf:{},last:{},vol:0.7,on:true,active:0};
let SNDDEF={}, SNDS={}, VOICE_OF=()=>null;
let SND_PACK_URL=null, SND_PACK=null;
function sndBytes(id){ if(SND_PACK_URL){ SND_PACK=SND_PACK||fetch(SND_PACK_URL).then(r=>r.json()); return SND_PACK.then(p=>{ const b=atob(p[id]||''); const u=new Uint8Array(b.length); for(let i=0;i<b.length;i++) u[i]=b.charCodeAt(i); return u.buffer; }); }
  return fetch(SND_DIR+id+'.mp3').then(r=>r.arrayBuffer()); }
function audioCtx(){ if(!AUD.ctx){ try{ AUD.ctx=new (window.AudioContext||window.webkitAudioContext)(); }catch(e){ return null; } } if(AUD.ctx.state==='suspended') AUD.ctx.resume().catch(()=>{}); return AUD.ctx; }
function loadSnd(id){ const c=audioCtx(); if(!c) return null; if(!AUD.buf[id]) AUD.buf[id]=sndBytes(id).then(b=>c.decodeAudioData(b)).catch(()=>null); return AUD.buf[id]; }
function playSnd(id,vol=1,force){ if((!AUD.on&&!force)||!id||id==='none') return; const c=audioCtx(); if(!c) return; const now=performance.now();
  if(!force&&((AUD.last[id]&&now-AUD.last[id]<70)||AUD.active>=10)) return; AUD.last[id]=now;
  const p=loadSnd(id); p&&p.then(b=>{ if(!b) return; const src=c.createBufferSource(); src.buffer=b; const g=c.createGain(); g.gain.value=AUD.vol*vol; src.connect(g).connect(c.destination); AUD.active++; src.onended=()=>AUD.active--; src.start(); }); }
function pieceSnd(id){ const e=(typeof EDITS!=='undefined'&&EDITS[id])||null; if(e&&e.snd) return e.snd==='none'?null:e.snd; return SNDDEF[id]||null; }
function layerSnd(L){ if(!L||L.snd==='none') return null; return L.snd||pieceSnd(L.p); }
// ---------- deliveries and their settings ----------
const DEL={
 cast:{label:'At caster (once)',p:['t','n','rndN','nMax','gap','gapMax','s','dx','dy','rr','a','hitT'],hit:1},
 aura:{label:'Aura on caster (loop)',p:['t','s','dur','dx','dy','a']},
 burst:{label:'Burst from caster',p:['t','n','rndN','nMax','gap','gapMax','s','grow','rr','a','hitT'],hit:1},
 fly:{label:'Flies to target',p:['t','n','rndN','nMax','gap','gapMax','s','speed','dy','rr','a'],hit:1},
 home:{label:'Homing (curved)',p:['t','n','rndN','nMax','gap','gapMax','s','speed','curve','multi','rr','a'],hit:1},
 fan:{label:'Fan of projectiles',p:['t','n','rndN','nMax','s','spread','speed','converge','a'],hit:1},
 ring:{label:'Ring: outward or inward, straight or spiralling',p:['t','n','rndN','nMax','hold','s','speed','r','still','inward','inner','spin','a','hitT'],hit:1},
 sky:{label:'Falls from sky',p:['t','area','rndN','nMax','gap','gapMax','s','speed','spreadR','a'],hit:1},
 at:{label:'Appears on target',p:['t','n','rndN','nMax','gap','gapMax','s','dx','dy','rr','a','hitT'],hit:1},
 around:{label:'Around target',p:['t','n','rndN','nMax','gap','gapMax','r','s','rr','a','hitT'],hit:1},
 multi:{label:'On every target',p:['t','s','loop','dur','dy','a']},
 field:{label:'Field at target (loop)',p:['t','s','dur','dy','rr','a']},
 under:{label:'Under target feet (loop)',p:['t','s','dur','a']},
 mark:{label:'Over target head (loop)',p:['t','s','dur','dy','rr','a']},
 line:{label:'Line past target',p:['t','n','rndN','nMax','gap','gapMax','s','rr','a','hitT'],hit:1},
 orbit:{label:'Orbits caster',p:['t','n','rndN','nMax','s','dur','r','inner','spin','keep','then','a'],hit:1},
 dash:{label:'Dash with caster',p:['t','s','speed','a'],hit:1},
 scatter:{label:'Spreads from a point (to a circle, random spots or random enemies nearby)',p:['t','n','rndN','nMax','gap','gapMax','from','r','goal','crawl','rndSpot','hold','s','speed','face','a'],hit:1},
 appear:{label:'Appears anywhere, then homes in',p:['t','n','rndN','nMax','gap','gapMax','zone','r','hold','s','speed','curve','multi','face','a'],hit:1},
 overhead:{label:'Over caster\'s head, then flies',p:['t','n','rndN','nMax','gap','gapMax','hold','dy','rr','s','speed','multi','face','a'],hit:1},
 pierce:{label:'Flies straight through targets',p:['t','n','rndN','nMax','gap','gapMax','s','speed','range','dy','rr','turn','face','a'],hit:1},
 wall:{label:'Wall sweeping forward',p:['t','n','spc','s','speed','range','dy','conv','turn','face','a'],hit:1},
 chain:{label:'Jumps from target to target',p:['t','chain','wait','s','speed','face','a'],hit:1},
};
for(const k of ['fly','home','fan','ring','sky']) DEL[k].p.splice(DEL[k].p.indexOf('a'),0,'turn','face');
for(const k of ['fly','home','fan','sky','scatter','appear','overhead']) DEL[k].p.splice(DEL[k].p.indexOf('a'),0,'chain','wait');
for(const k of ['at','multi','field','under','mark']) DEL[k].p.splice(DEL[k].p.indexOf('a'),0,'stick');
// a second move after the first one ends: the piece stops where its own move ends (ring at full radius, sky-fall on the
// ground, scatter spot, end of a line...) and then homes in on or converges on a target. See NX in spawn0.
const NEXT_OK=['fly','home','fan','ring','sky','scatter','appear','overhead','pierce','wall'];
for(const k of NEXT_OK) DEL[k].p.splice(DEL[k].p.indexOf('a'),0,'next','nextWait','nextSpd','nextCurve','nextHit1');
// the second move can also be a return, to the caster or to where the piece started. It works after any move but a summon, and
// hits every enemy it touches on the way, also those already hit on the way out.
const RETURNS=['caster','start'], returnsOn=L=>!!L&&RETURNS.includes(L.next)&&L.d!=='summon'&&!(L.d==='show'&&L.life==='end');
const nextOn=L=>!!L.next&&!RETURNS.includes(L.next)&&NEXT_OK.includes(L.d)&&!(L.d==='ring'&&+L.still);
// "Returns to the caster" was once a tick box (back:1) of these three moves; elsewhere it was a leftover without effect
function oldBack(L){ if(L.back==null) return L; const o=Object.assign({},L); delete o.back;
  if(+L.back&&['fly','pierce','wall'].includes(L.d)) o.next=L.from&&L.from!=='caster'?'start':'caster'; return o; }
const FOLLOW_DEF={mark:1,under:1};
// ---------- one generic "Appears" move ----------
// It replaces the ten standing moves (at caster, aura, burst, on target, around target, on every target, field, under feet,
// over head, line past target). Old layers are turned into it when they play or open, with the same places and timings.
DEL.show={label:'Appears (on caster, target, ally or ground)',p:['t','to','stag','pos','raw','arr','r','n','rndN','nMax','gap','gapMax','s','grow','rise','dx','dy','rr','life','dur','att','lag','a','hitT'],hit:1};
const OLDMOVES=['cast','aura','burst','at','around','multi','field','under','mark','line'];
// chop down: a blade lying flat swings down onto the target; the handle stays where it is
const CHOPEND={};
// the blade's angle on screen at a moment of the swing (it speeds up as it falls), and where its tip is
function chopTh(C,age){ const u=Math.min(1,Math.max(0,age/C.swing)), q=u*u*(3-2*u)*0.4+u*u*0.6, d=(C.from+(C.to-C.from)*q)*Math.PI/180; return C.fw>0?d:Math.PI-d; }
function chopTip(C,age){ const th=chopTh(C,age); return {x:C.piv.x+Math.cos(th)*C.len,y:C.piv.y+Math.sin(th)*C.len}; }
function bladeEnds(id,g0,ax0,ay0){ const k=id+'|'+g0; if(CHOPEND[k]) return CHOPEND[k]; const a=AT[id], im=img(id); if(!a||!im.complete||!im.naturalWidth) return null;
  const w=Math.ceil(a.fw/a.s), h=Math.ceil(a.fh/a.s), c=document.createElement('canvas'); c.width=w; c.height=h; const x=c.getContext('2d',{willReadFrequently:true});
  drawPiece(x,id,0,ax0,ay0,1,0,1,false,1,1,a.dax?g0:undefined); let d; try{ d=x.getImageData(0,0,w,h).data; }catch(e){ return null; }
  const pts=[]; for(let yy=0;yy<h;yy+=1) for(let xx=0;xx<w;xx+=1){ const i=(yy*w+xx)*4, v=Math.max(d[i],d[i+1],d[i+2])*d[i+3]/255; if(v>60) pts.push(xx,yy); }
  if(pts.length<8) return null; let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9; for(let i=0;i<pts.length;i+=2){ const px=pts[i],py=pts[i+1]; if(px<x0)x0=px; if(px>x1)x1=px; if(py<y0)y0=py; if(py>y1)y1=py; }
  const band=(axis,lo)=>{ let sx=0,sy=0,n=0; const edge=axis==='x'?(lo?x0:x1):(lo?y0:y1), span=Math.max(4,(axis==='x'?x1-x0:y1-y0)*0.06);
    for(let i=0;i<pts.length;i+=2){ const q=axis==='x'?pts[i]:pts[i+1]; if(Math.abs(q-edge)<=span){ sx+=pts[i]; sy+=pts[i+1]; n++; } } return [sx/n-ax0,sy/n-ay0]; };
  return CHOPEND[k]={left:band('x',1),right:band('x',0),top:band('y',1),bottom:band('y',0),wide:(x1-x0)>=(y1-y0)}; }
const RET_ONLY=['orbit','chain','dash'];
for(const k of RET_ONLY) DEL[k].p.splice(DEL[k].p.indexOf('a'),0,'next','nextWait','nextSpd');
DEL.show.p.splice(DEL.show.p.indexOf('a'),0,'next','nextWait','nextSpd');
DEL.chop={label:'Chop down (blade swings down, the handle stays put)',p:['t','to','pos','chopAt','handle','chopFrom','chopTo','chopMs','chopHold','s','dx','dy','next','nextWait','nextSpd','a','hitT'],hit:1};
// summoned beast: runs out beside the caster to its target (another one if it falls), bites it a few times, then runs off and fades
DEL.summon={label:'Summoned beast (runs to the target and attacks)',p:['t','uStr','to','n','gap','gapMax','bites','biteGap','sumMax','bspd','s','dx','dy','a'],hit:1};
// places on a unit: [label, x, y, on the ground, forward]; forward = towards the one it faces (caster -> target, others -> caster)
const POSN={chest:['Chest',0,-25],head:['Over the head',0,-82],feet:['Under the feet',0,4,1],ground:['On the ground',0,0,1],right:['Right side',45,-25],left:['Left side',-45,-25],
  front:['In front',0,-25,0,45],behind:['Behind',0,-25,0,-45],sky:['High above',0,-150],point:['Exact point (offsets only)',0,0]};
// ---------- fitting a piece to a place on a unit ----------
// Each character's height (head top above its feet) is measured from its standing picture (data: ht); each piece's visible
// box around its anchor point (data: vis = [left, top, right, bottom], over all frames and views). "Fit" places the visible
// picture, not the anchor: under the feet / on the ground = its footprint centred on the feet, chest = its middle at the
// chest, over the head = its bottom on the head top. Layers turned from the old moves keep the anchor placement (raw).
function unitH(u){ const c=!u?null:u===CASTER?CASTERS[curCaster]:(u.ally||u.arena)?CASTERS[u.look]:(typeof ENEMIES!=='undefined'&&u.look!=null)?ENEMIES[u.look]:null; return Math.max(60,Math.min(92,(c&&c.ht)||80)); }
function unitSpot(u,key){ const H=unitH(u&&(u.unit||u)), P=POSN[key]||POSN.chest; let x=P[1], y=key==='head'?-H-4:key==='feet'?0:key==='ground'?0:key==='sky'?-150:key==='point'?0:-Math.round(H*0.55);
  if(P[4]){ const to=u===(SD||DEFSIDE).me?((SD||DEFSIDE).main||{x:u.x+1,y:u.y}):(SD||DEFSIDE).me; let vx=to.x-u.x, vy=(to.y-u.y)*2, l=Math.hypot(vx,vy); if(l<1){ vx=1; vy=0; l=1; } x+=P[4]*vx/l; y+=P[4]*vy/l*GSQ; }
  return {x,y,g:P[3]?1:0}; }
// where the anchor goes so the visible picture sits on the spot, and the hit centre relative to the anchor
function fitPiece(id,s,key,sx,sy){ const a=AT[id], v=a&&a.vis; if(!v) return {x:sx,y:sy,hc:null};
  const k=(s||1)/(a.s||1), L=v[0]*k, T=v[1]*k, R=v[2]*k, B=v[3]*k, cx=(a.ox!=null?a.ox*(s||1):(L+R)/2), vw=R-L, vh=B-T;   // across: the picture's weighted centre (a few wide frames do not pull it aside)
  let ay;
  if(key==='feet'||key==='ground'){ const fp=Math.min(vh,vw*GSQ);
    // the game's own anchor is its ground point when it lies in the base of the picture (rings, vortices); otherwise the base is estimated:
    // a footprint as deep as half the picture's width, centred on the feet
    ay=(0>=B-fp&&0<=B)?sy:sy-(B-fp/2); return {x:sx-cx,y:ay,hc:{x:cx,y:sy-ay}}; }
  if(key==='head') ay=sy-B; else ay=sy-(T+B)/2;
  return {x:sx-cx,y:ay,hc:{x:cx,y:(T+B)/2}}; }
function toShow(L){ if(!L||!OLDMOVES.includes(L.d)) return L; const o=Object.assign({},L,{d:'show'}), dy=+L.dy||0, st=L.stick!=null&&L.stick!==''?!!+L.stick:null;
  const att=f=>(st==null?f:st)?'follow':'stay'; delete o.stick; delete o.loop;
  switch(L.d){
  case 'cast': Object.assign(o,{to:L.from||'caster',pos:'chest',dy:dy+5}); break;
  case 'aura': Object.assign(o,{to:L.from||'caster',pos:'chest',dy:dy-5,life:'dur',n:1,rr:0}); break;
  case 'burst': Object.assign(o,{to:L.from||'caster',pos:'ground',dx:0,dy:0}); break;
  case 'at': Object.assign(o,{pos:'chest',att:att(false)}); break;
  case 'around': Object.assign(o,{pos:'chest',arr:'circle',dx:0,dy:5}); break;
  case 'multi': Object.assign(o,{to:'eachE',stag:80,n:1,rr:0,pos:'chest',dy:L.loop?dy-15:dy,life:L.loop?'dur':'',att:att(false)}); break;
  case 'field': Object.assign(o,{pos:L.lift?'sky':dy>=-20?'ground':'point',dy:dy-5,life:'dur',n:1,att:att(false)}); delete o.lift; break;
  case 'under': Object.assign(o,{pos:'feet',dx:0,dy:0,rr:0,n:1,life:'dur',att:att(true)}); break;
  case 'mark': Object.assign(o,{pos:'head',life:'dur',n:1,att:att(true)}); break;
  case 'line': Object.assign(o,{pos:'point',arr:'line',dx:0,dy:0}); break; }
  if(o.from!=null&&['cast','aura','burst'].includes(L.d)) delete o.from;
  if(!o.att) o.att='stay';   // the old moves stayed where they appeared
  o.raw=1;                    // and were placed by the art's anchor point
  for(const k in o) if(o[k]===''||o[k]==null) delete o[k];
  return o; }
// the old move a generic one behaves like for damage defaults (so converted layers keep their numbers)
function moveKind(L){ if(!L||L.d!=='show') return L&&L.d; const own=!L.to||!['caster','ally','allyLow','eachA'].includes(L.to)?0:1, lasting=!!L.life;
  if(L.to==='eachE') return 'multi';
  if(own) return lasting?'aura':(L.pos==='ground'||L.pos==='feet')?'burst':'cast';
  if(lasting) return L.pos==='head'?'mark':'field';
  return L.arr==='circle'?'around':L.arr==='line'?'line':'at'; }
function upgradeLayers(ls){ return (ls||[]).map(L=>{ if(!L||typeof L!=='object') return L; const o=toShow(oldBack(L));
  if(o.dmg==='heal'||o.dmg==='buff'){ o.fOn=1; o.heal=o.dmg==='heal'?(o.share??100):0; if(o.imp!=null) o.fimp=o.imp; if(o.every!=null) o.fevery=o.every; if(o.areaR!=null) o.fareaR=o.areaR; o.dmg='none'; } if(o.hit) o.hit=upgradeLayers(o.hit); return o; }); }
// anchors: who or where a piece starts from / aims at / is placed on
function liveAllies(){ if(SD) return SD.matesAlive(); return [...((typeof AL!=='undefined'&&(typeof alliesOn!=='function'||alliesOn()))?AL.filter(a=>a.state!=='die'):[]),...SUMS.filter(alive)]; }
function liveFoes(){ if(SD) return SD.foesAlive(); const a=TG.filter(alive); return a.length?a:TG; }
function anchorOf(k,ctx,ex){ ctx=ctx||{}; const S=SD||DEFSIDE; const nx=a=>ex?a.filter(q=>q!==ex):a;
  switch(k){ case 'caster': return S.me; case 'spot': return spotPt();
    case 'target': return ctx.child?(alive(S.main)?S.main:(ctx.tg||S.main)):(ctx.tg||S.main);   // in a hit layer, "Main target" means the cast's target, not where the parent hit
    case 'nearE': { const f=nx(liveFoes()); if(ex&&!f.length) return null; return f.length?f.reduce((b,q)=>gdist(q,S.me)<gdist(b,S.me)?q:b):(ctx.tg||S.main); }
    case 'rndE': { const f=nx(liveFoes()); if(ex&&!f.length) return null; return f.length?f[Math.floor(Math.random()*f.length)]:(ctx.tg||S.main); }
    case 'ally': { const a=nx(liveAllies()); if(ex&&!a.length) return null; return a.length?a[Math.floor(Math.random()*a.length)]:S.me; }
    case 'allyLow': { const a=nx(liveAllies()); if(ex&&!a.length) return null; return a.length?a.reduce((b,q)=>q.hp/q.max<b.hp/b.max?q:b):S.me; }
    case '_ufrom': return ctx.ufrom; case '_uto': return ctx.uto;
    default: return ctx.tg||S.main; } }
// a place on a unit or point (POSN), relative to where the moving moves already aim (chest height)
function posOff(base,key,rel){ const P=POSN[key]; if(!P) return {x:0,y:0,g:0}; let x=P[1], y=P[2]-(rel?-25:0);
  if(P[4]){ const to=base===CASTER?(MAIN||{x:base.x+1,y:base.y}):CASTER; let vx=to.x-base.x, vy=(to.y-base.y)*2, l=Math.hypot(vx,vy); if(l<1){ vx=1; vy=0; l=1; } x+=P[4]*vx/l; y+=P[4]*vy/l*GSQ; }
  return {x,y,g:P[3]?1:0}; }
function shifted(u,key){ if(!key||!POSN[key]) return u; const U=u&&(u.unit||u), o=(U&&(U.home||U===(SD||DEFSIDE).me))?(p=>({x:p.x,y:p.y+25}))(unitSpot(U,key)):posOff(u,key,true); if(!o.x&&!o.y) return u; return {get x(){return u.x+o.x;},get y(){return u.y+o.y;},unit:u}; }
// pieces that follow a unit with a delay read where it was that long ago
function trailAt(q,t){ const tr=q.trail; if(!tr||!tr.length) return q; for(let i=tr.length-1;i>=0;i--) if(tr[i].T<=t) return tr[i]; return tr[0]; }
const ANCH={cast:['from'],aura:['from'],burst:['from'],fly:['from','to'],home:['from','to'],fan:['from','to'],ring:['from','to'],sky:['to'],at:['to'],around:['to'],field:['to'],under:['to'],mark:['to'],line:['to'],orbit:['from','to'],scatter:['from'],appear:['to'],overhead:['from','to'],pierce:['from','to'],wall:['from','to'],chain:['to'],dash:['to']};
ANCH.show=['to'];
for(const k in ANCH) for(const a of ANCH[k].slice().reverse()) if(DEL[k]&&!DEL[k].p.includes(a)) DEL[k].p.splice(1,0,a);
for(const k in ANCH) if(k!=='show'&&!OLDMOVES.includes(k)&&DEL[k]) for(const [a,b] of [['to','toAt'],['from','fromAt']]) if(ANCH[k].includes(a)&&!DEL[k].p.includes(b)) DEL[k].p.splice(DEL[k].p.indexOf(a)+1,0,b);
for(const k in ANCH) if(k!=='show'&&DEL[k]&&!DEL[k].p.includes('stag')){ const i=Math.max(DEL[k].p.indexOf('fromAt'),DEL[k].p.indexOf('toAt'),DEL[k].p.indexOf('from'),DEL[k].p.indexOf('to')); DEL[k].p.splice(i+1,0,'stag'); }
const CENTRED=['cast','aura','burst','orbit','ring','scatter'], PLACED=['sky','at','around','field','under','mark','line','chain','show','chop'];
const SHAPED=['fly','home','fan','sky','ring','scatter','appear','overhead','pierce','chain','wall','dash'];
for(const k of SHAPED) DEL[k].p.splice(DEL[k].p.indexOf('a'),0,'shape','amp','waves');
for(const k in DEL) DEL[k].p.push('ghost','ghostGap','ghostA0','ghostA1','tintM','tint','tintS','tintW','tintT','rot','fixed','yaw','mirror','flip','flipSpd','leash','ldx','ldy');
const DMGK=['dmg','imp','every','pass','touchR','areaR','ptype','share','flinch','flinchS'];
const LEASHED=['leash','ldx','ldy','s','a','tint','tintS','tintW','tintM','tintT','ghost','ghostGap','ghostA0','ghostA1','turn','face','rot','fixed','yaw','mirror','flip','flipSpd'];
for(const k in DEL) DEL[k].p.push(...DMGK);
// chasing: moving pieces aimed at a unit follow it while they fly; they give up after a distance or when it leaves an area
const CHASERS=['fly','home','fan','appear','overhead','orbit'];
for(const k of CHASERS){ const p=DEL[k].p, i=p.indexOf('speed'); p.splice(i<0?p.indexOf('a'):i+1,0,'chase','chaseD','chaseR'); }
// "switch to a new target" (sw): for a move that flies to one enemy (the first one, or the second: `next`). Off (the
// default): the piece flies on to where the enemy fell. The same rule is in the battle engine (skill.rs `switches`).
const SWITCH_OK=['fly','home','fan','appear','overhead'];
for(const k of new Set([...SWITCH_OK,...NEXT_OK])) DEL[k].p.splice(DEL[k].p.indexOf('a'),0,'sw');
const switch1=L=>SWITCH_OK.includes(L.d)&&(L.d!=='fan'||!!+L.converge)&&L.chase!=='no'&&!['caster','ally','allyLow','eachA','spot'].includes(L.to);
const switchOk=L=>(switch1(L)||nextOn(L))&&!(R=>R.type!=='aoe'&&R.pass)(resolveDmg(L,false));   // one that passes through hits everyone on its line and flies on
const switchOn=L=>!!+L.sw&&switchOk(L);
// when a moving piece makes its impact (damage and its hit layers)
const MOVERS=['fly','home','fan','ring','sky','orbit','scatter','appear','overhead','pierce','wall','chain','dash'];
for(const k of MOVERS){ const p=DEL[k].p; p.splice(p.indexOf('dmg'),0,'impact'); }
// Damage of one piece: type (single / aoe), number of impacts, gap between them, pass through, radii, damage type.
const AUTO_T={fly:'single',home:'single',fan:'single',ring:'single',scatter:'single',appear:'single',overhead:'single',chain:'single',dash:'single',pierce:'single',wall:'single',orbit:'single',
  sky:'aoe',at:'aoe',multi:'aoe',line:'aoe',around:'aoe',burst:'aoe',field:'aoe',under:'aoe'};
AUTO_T.chop='single'; AUTO_T.summon='single';
// ---------- combos: reusable groups of pieces ----------
// Adding a combo to a skill copies its layers into the skill (editable there, independent of the combo).
// Older data may still hold a reference layer {combo:id, ...}: it plays the combo's layers. Its own fields override the combo's first layer (how it is delivered, count, anchors,
// scale...), its own hit list is added to the combo's, and the combo's other layers follow with the same start offset.
let COMBOS={}, BEFORE_PLAY=()=>{};
function comboCopy(id){ syncCombos(); const ex=expandCombos([{combo:id}]); ex.forEach(function strip(x){ delete x.cref; (x.hit||[]).forEach(strip); }); return ex; }
function comboLayers(id){ const c=COMBOS[id]; return c&&c.layers&&c.layers.length?c.layers:null; }
function expandCombos(ls,depth){ depth=depth||0; const out=[]; const cp=x=>JSON.parse(JSON.stringify(x));
  for(const L of ls||[]){ if(!L) continue;
    if(L.combo){ const c=comboLayers(L.combo); if(!c||depth>6) continue; const t0=+L.t||0, root=cp(c[0]);
      for(const k in L){ if(k==='combo'||k==='hit') continue; if(k==='d'&&(!L.d||L.d==='combo')) continue; root[k]=L[k]; }
      if(root.combo===L.combo) delete root.combo;
      root.hit=(root.hit||[]).concat(cp(L.hit||[])); root.cref=L.combo;
      const rest=c.slice(1).map(x=>{ const y=cp(x); y.t=(+y.t||0)+t0; return y; });
      out.push(...expandCombos([root,...rest],depth+1)); continue; }
    out.push(L.hit&&L.hit.length?Object.assign({},L,{hit:expandCombos(L.hit,depth+1)}):L); }
  return out; }
// Piece catalogue damage defaults: apply to every use of the piece; a layer's own setting always wins.
// UPR[id]: the piece stays upright when a move carries it (whirlwinds, pillars, fields...). Filled from the catalogue:
// automatic = single-picture pieces that are not projectiles; a piece's own setting overrides it.
let UPR={}; const turnOf=L=>(L.turn!=null&&L.turn!=='')?(+L.turn?1:0):(UPR[L.p]?0:1);
let PDMG={}; const PDK=['dmg','imp','every','pass','areaR','touchR','ptype','share'];
function pieceDefaults(L){ const d=L&&PDMG[L.p]; if(!d) return L; let o=null;
  for(const k of PDK){ if(d[k]==null||d[k]==='') continue; const cur=L[k]; if(cur==null||cur===''||(k==='dmg'&&cur==='auto')){ o=o||Object.assign({},L); o[k]=d[k]; } } return o||L; }
// ---------- when an attached piece plays ----------
// A piece in another piece's list (hit) plays at its impacts, or, with `when`: 'every' = again and again (each evMs ms) where that
// piece is while it moves or stands; 'with' = moves along with it, ldx / ldy px beside it. A companion is only seen: what it does
// comes from the pieces it drops itself.
const DROP_MIN=50, DROP_MAX=100, DROP_DIST=400;   // shortest gap ms, most drops of one piece, and the flight px assumed when counting them (as in the game, crates/battle/src/skill.rs)
const isDrop=h=>!!h&&h.when==='every', isRide=h=>!!h&&h.when==='with', onHits=L=>((L&&L.hit)||[]).filter(h=>h&&!isDrop(h)&&!isRide(h)), dropGap=h=>Math.max(DROP_MIN,+h.evMs||200);
const FLIERS=['fly','home','fan','appear','overhead','pierce','wall'];   // dropped, these fly from there to the cast's target
// older skills tie a piece to layer number `leash`: it becomes that layer's companion. The list keeps its places (null where one was tied).
function tie(ls){ const lead=L=>L?Math.trunc(+L.leash||0):0; if(!(ls||[]).some(L=>lead(L)>0)) return ls||[];
  const grow=i=>{ const o=Object.assign({},ls[i]), more=[]; ls.forEach((x,j)=>{ if(j===i||lead(x)!==i+1) return; const c=grow(j); if(+o.turn&&(c.turn==null||c.turn==='')){ c.turn=1; c.face=o.face; } delete c.leash; c.when='with'; more.push(c); }); if(more.length) o.hit=(o.hit||[]).concat(more); return o; };
  return ls.map((L,i)=>L&&!(lead(L)>0)?grow(i):null); }
// about how long one copy of a piece moves (second move or way back included), to count what it drops
function moveMs(L){ const k=moveKind(L), num=(x,d)=>+L[x]>0?+L[x]:d, sp=Math.max(50,+L.speed||(k==='sky'?900:750)), hold=+L.hold||0, stay=['aura','field','under','mark','orbit'].includes(k)||L.life==='dur'?num('dur',1500):lenMs(L.p);
  const first=k==='ring'?num('r',300)/sp*1000+hold:k==='scatter'?num('r',160)/sp*1000+hold:k==='pierce'||k==='wall'?num('range',600)/sp*1000:k==='sky'?380/sp*1000:k==='appear'||k==='overhead'?Math.max(DROP_DIST/sp*1000,num('hold',250)+200):k==='fly'||k==='home'||k==='fan'||k==='dash'?DROP_DIST/sp*1000:stay;
  return first+(nextOn(L)||returnsOn(L)?(+L.nextWait||0)+DROP_DIST/(+L.nextSpd||sp)*1000:0); }
const dropCount=(h,ms)=>Math.min(DROP_MAX,Math.floor(ms/dropGap(h)));
function resolveDmg(L,child){ L=pieceDefaults(L);
  const g=GHIT[L.p], rep=g&&g.rule.startsWith('repeat');
  if(L&&L.d==='show') L=Object.assign({},L,{d:moveKind(L)});
  const passSet=L.pass!=null&&L.pass!=='', passDef=['pierce','wall','orbit'].includes(L.d)&&!(L.d==='wall'&&L.conv)||L.dmg==='pierce';
  let type,x,every=L.every!=null&&L.every!==''?+L.every:(rep&&g.iv?g.iv:300),pass=passSet?!!+L.pass:passDef;
  const legacy={once:'single',pierce:'single',area:'aoe',tick:'aoe'};
  if(L.dmg==='heal'||L.dmg==='buff'){ type='single'; x=0; }   // old heal / buff pieces: their effect is the friend part (resolveFriend)
  else if(L.dmg==='none'){ if(+L.dbOn===1){ type=(AUTO_T[moveKind(L)]==='aoe')?'aoe':'single'; x=1; L.__nd=1; } else { type='single'; x=0; } }
  else if(legacy[L.dmg]){ type=legacy[L.dmg];
    if(L.dmg==='tick'){ every=+L.tick||every; x=+L.hitsMax||Math.max(1,Math.round((+L.dur||1500)/every)); } else { x=+L.nHit||1; if(L.nGap!=null&&L.nGap!=='') every=+L.nGap; } }
  else if(L.dmg==='single'||L.dmg==='aoe'||L.dmg==='heal'||L.dmg==='buff'){ type=L.dmg; x=1; }
  else { // auto
    if(child||+L.leash>0||!AUTO_T[L.d]||(L.d==='ring'&&false)){ type=AUTO_T[L.d]||'single'; x=0; }
    else { type=(L.d==='ring'&&L.still)?'aoe':AUTO_T[L.d]; x=1;
      if(L.d==='field'||L.d==='under') x=Math.max(1,Math.round((+L.dur||1500)/every)); } }
  if(L.imp!=null&&L.imp!=='') x=Math.max(0,+L.imp|0);
  else if(L.d==='summon'&&x>0) x=Math.max(1,+(L.bites??3)||3);   // a beast: one impact per bite
  const nd=!!L.__nd; delete L.__nd;
  return {noDmg:nd,on:L.impact||'',type,x,every:Math.max(0,every),pass:type==='single'&&pass,areaR:L.areaR!=null&&L.areaR!==''?+L.areaR:null,touchR:+L.touchR||0,ptype:L.ptype||'',share:L.share!=null&&L.share!==''?+L.share:100,flinch:+L.flinch||0,flinchS:L.flinchS!=null&&L.flinchS!==''?+L.flinchS:0.33}; }
// ---------- damage formula: the most damage one cast can do to one target ----------
// F (damage factor) = sum over pieces of  N x ( X x S/100 + poison + children )
//   N = pieces of that layer that can reach one target, X = impacts, S = damage share %
// Max cast damage = Attack x Power/100 x level x instinct x 1.1 x F   (1.1 = top of the +-10% roll; before resistance)
// Cycle = max(cooldown, attack time);  max damage per second = max cast damage / cycle
// the friend part of a piece: heals (share % of a hit) and buffs the hero and allies inside its area
function resolveFriend(L){ if(!L) return null; const old=L.dmg==='heal'||L.dmg==='buff'; if(!old&&!+L.fOn) return null;
  const n=v=>v!=null&&v!==''&&!isNaN(+v);
  return old?{share:L.dmg==='heal'?(n(L.share)?+L.share:100):0,x:Math.max(1,+L.imp||1),every:n(L.every)?+L.every:300,areaR:n(L.areaR)?+L.areaR:null,touchR:+L.touchR||0,on:L.impact||'',buffs:[]}
    :{share:n(L.heal)?+L.heal:0,x:Math.max(1,+L.fimp||1),every:n(L.fevery)?+L.fevery:300,areaR:n(L.fareaR)?+L.fareaR:null,touchR:+L.touchR||0,on:L.impact||'',buffs:L.fbuffs||[],single:L.ftype==='single'}; }
function reachN(L){ const RP=Math.min(20,Math.max(1,Math.round(+(L&&L.rep)||1))); return RP*reachN1(L); }
function reachN1(L){ if(L&&L.d==='show') L=Object.assign({},L,{d:moveKind(L)}); const n0=Math.max(1,(L.d==='wall'&&L.n==null)?5:(+L.n||1)), n=L.rndN&&L.d!=='sky'?Math.max(n0,+L.nMax||n0):n0;
  if(L.d==='sky'){ const a=Math.max(1,+L.area||1); return L.rndN?Math.max(a,+L.nMax||a):a; }
  if(['field','under','mark','aura','dash','multi'].includes(L.d)) return 1;
  if(L.d==='chain') return 0; // its jumps go to other targets
  if(L.d==='wall'&&!L.conv){ const R=resolveDmg(L,false), r=R.touchR||touchOf(L.p,+v(L,'s')||1), sc=+v(L,'spc'); return Math.min(n,Math.max(1,Math.floor(2*r/sc)+1)); }
  return n; }
function poisonTicks(po,K,gapMs){ const m=Math.max(1,+po.ticks||6), iv=COMBAT.tick_interval(m,+po.secs||3.3), mode=po.mode||'refresh';
  if(K<=0) return 0; if(mode==='stack') return K*m; if(mode==='ignore') return m*Math.max(1,Math.ceil(K*gapMs/Math.max(1,m*iv)));
  return m+(K-1)*Math.min(m,Math.floor(gapMs/iv)); }
function dmgModel(layers,dtype,skFx,child,out,path){ out=out||{F:0,multi:0,other:0,rows:[]}; skFx=skFx||{}; if(!child&&!path) layers=tie(expandCombos(layers||[]));
  (layers||[]).forEach((L,i)=>{ if(!L||!L.p||!L.d) return; const R=resolveDmg(L,!!child), N=reachN(L)*(returnsOn(L)?2:1), P=(path||'')+(path?'.':'')+(i+1);
    const t=R.ptype||dtype||'phys', TI=typeInfo(t), tf=TI.fx||{}, S=R.noDmg?0:R.share/100, K=N*R.x, gap=R.x>1?R.every:(+L.gap||0);
    let inst=0, pois=0;
    { const FR=resolveFriend(L); if(FR){ if(FR.share>0) out.H=(out.H||0)+N*FR.x*FR.share/100*(1+(skFx.hot&&skFx.hot.on?(+skFx.hot.pct||30)/100*Math.max(1,+skFx.hot.ticks||6):0)); out.rows.push({path:P,p:L.p,d:L.d,N,X:FR.x,S:FR.share,type:FR.share>0?'heal':'buff',t:'friends',inst:0,pois:0,kids:0,f:0,child:!!child,rad:0}); } }
    if(R.x>0){ inst=K*S; const pd=dbAt(layerDebuffs(L,R,t).find(b=>b&&b.stat==='poison')||(skFx.poison&&skFx.poison.on?{stat:'poison',chance:skFx.poison.chance}:null),modelLv()); if(pd&&S>0){ const tk=Math.max(1,Math.round(+pd.secs||6)); pois+=S*(+pd.val||0)/100/tk*(+pd.chance==null||pd.chance===''?1:Math.min(100,+pd.chance)/100)*poisonTicks({ticks:tk,secs:+pd.secs||6,mode:'refresh'},K,gap); } }
    const pr=child?hitProb(L,layers):1; inst*=pr; pois*=pr;   // an impact piece with a chance counts by how often it happens
    const sub=dmgModel((L.hit||[]).map(h=>isDrop(h)||isRide(h)?null:h),dtype,skFx,true,null,P), KN=(L.d==='chain'?(child?0:1):N)*pr, kids=KN*sub.F, f=inst+pois+kids; // a top-level chain puts its hit pieces on the main target once
    const multi=R.x>0&&(R.type==='aoe'||R.pass||moveKind(L)==='multi'||(L.d==='sky'&&N>1)), chainJ=(L.d==='chain'?(L.chain!=null?+L.chain:2):+L.chain||0);
    out.F+=f; out.multi+=(multi?inst+pois:0)+KN*sub.multi; out.other+=chainJ*(R.x*S)*pr+KN*sub.other; out.multi+=0;
    const sc=+v(L,'s')||1, rad=R.type==='aoe'?(R.areaR!=null?R.areaR:Math.max(areaOf(L.p,sc,L.rot),R.touchR||touchOf(L.p,sc))):(R.touchR||touchOf(L.p,sc));
    out.rows.push({path:P,p:L.p,d:L.d,N,X:R.x,S:R.share,type:R.x?R.type+(R.pass?' pass':''):'none',t,inst,pois,kids,f,child:!!child,rad:Math.round(rad)});
    out.rows.push(...sub.rows);
    // the pieces it drops on its way, and those its companions drop
    const drops=(X,ms,at)=>(X.hit||[]).forEach((h,j)=>{ if(isRide(h)) drops(h,ms,at+'.'+(j+1)); if(!isDrop(h)) return; const n=dropCount(h,ms)*Math.max(1,reachN(L))*pr; if(!n) return;
      const D=dmgModel(X.hit.map((x,q)=>q===j?Object.assign({},x,{hGrp:''}):null),dtype,skFx,true,null,at); out.F+=n*D.F; out.multi+=n*D.multi; out.other+=n*D.other; if(D.H) out.H=(out.H||0)+n*D.H;
      out.rows.push(...D.rows.map(r=>Object.assign({},r,{N:r.N*n,inst:r.inst*n,pois:r.pois*n,kids:r.kids*n,f:r.f*n}))); });
    drops(L,moveMs(L),P); });
  return out; }
function cdOf(k,t){ if(!k) return 0; const c=k.cd; return Array.isArray(c)?(+c[t]||0):(+c||0); }
// MP cost of T t: a list gives each T its own cost; one number rises 30 % per T
function mpOf(k,t){ if(!k) return 0; const m=k.mp; return Array.isArray(m)?Math.round(+m[t]||+m.find(x=>+x>0)||10):Math.round((+m||10)*(1+0.3*t)); }
// balance targets (shown in the workshop): damage per second relative to Attack x level, at the default attack speed
const BAL={power:150,aspd:81,single:1,multi:0.7,cdBonus:0.25,grow:1.15,cap:1.6};
function balTarget(M,cd,power){ const at=COMBAT.attack_frames(BAL.aspd)*1000/18, C=Math.max(cd*1000||0,at), mshare=M.F>0?M.multi/M.F:0, role=1-(1-BAL.multi)*mshare, bonus=cd*1000>at?1+BAL.cdBonus:1;
  return {at,C,role,bonus,F:role*bonus*C/at*(BAL.power/Math.max(1,+power||BAL.power))}; }
function dmgLabel(R){ return R.x===0?'no damage':(R.type==='aoe'?'AoE':'single'+(R.pass?', pass through':''))+', '+R.x+' impact'+(R.x>1?'s':''); }
const TURNS={scatter:1,appear:1,overhead:1,chain:1};
const SELORD={rot:['','90','-90','180'],yaw:['','90','-90','180']};
function selEntries(k){ const o=SELS[k][1], ord=SELORD[k]; return ord?ord.filter(x=>x in o).map(x=>[x,o[x]]):Object.entries(o).sort((a,b)=>(a[0]===''?-1:b[0]===''?1:0)); }
const SELS={next:['Then, when the move ends',{'':'Nothing (stops there)',home:'Homes in on the target (curved)',conv:'Converges on the target (straight)',near:'Homes in on the nearest enemy',spread:'Each piece to a different enemy',caster:'Returns to the caster',start:'Returns to where it started'}],yaw:['Point on the ground (pieces drawn in many directions)',{'':'Along its path','90':'Turned 90° to the right (outward on a clockwise orbit)','-90':'Turned 90° to the left (inward on a clockwise orbit)','180':'Backwards'}],goal:['Goes to',{'':'Even circle',spots:'Random spots in the circle',enemies:'Random enemies in the circle'}],rot:['Turn the art once',{'':'No turn','90':'90° clockwise (horizontal ↔ vertical)','180':'180° (upside down)','-90':'90° counter-clockwise'}],mirror:['Mirror the art',{'':'No mirror',h:'Left ↔ right',v:'Top ↕ bottom'}],dmg:['Damage',{auto:'Auto',single:'Single target',aoe:'AoE (area)'}],ptype:['Damage type',{'':'The skill\'s type',phys:'Physical',ice:'Ice',fire:'Fire',light:'Lightning',poison:'Poison'}],shape:['Path',{line:'Straight',arc:'Arc',sine:'Sine wave',cosine:'Cosine bumps',zigzag:'Zigzag',spiral:'Spiral loops'}],flip:['3D flip',{'':'None',x:'Around X = 0 (vertical centre line)',y:'Around Y = 0 (horizontal centre line)',xy:'Around both'}],from:['Starts from',{'':'Default',caster:'Caster',target:'Main target',nearE:'Nearest enemy',rndE:'Random enemy',eachE:'Each enemy (one copy each)',ally:'Random ally',allyLow:'Ally with the lowest HP',eachA:'Each ally (one copy each)',spot:'Ground spot'}],to:['Aims at',{'':'Default',target:'Main target',caster:'Caster',nearE:'Nearest enemy',rndE:'Random enemy',eachE:'Each enemy (one copy each)',ally:'Random ally',allyLow:'Ally with the lowest HP',eachA:'Each ally (one copy each)',spot:'Ground spot'}],fromAt:['Start at',{'':'Default',head:'Over the head',feet:'Under the feet',right:'Right side',left:'Left side',front:'In front',behind:'Behind',sky:'High above'}],toAt:['Aim at',{'':'Default',head:'Over the head',feet:'Under the feet',right:'Right side',left:'Left side',front:'In front',behind:'Behind'}],pos:['Where on it',{chest:'Chest',head:'Over the head',feet:'Under the feet',ground:'On the ground',right:'Right side',left:'Left side',front:'In front',behind:'Behind',sky:'High above',point:'Exact point (offsets only)'}],chase:['Chases the target',{'':'Default (yes)',yes:'Yes: follows it while flying',no:'No: flies to where it was'}],impact:['Impact happens',{'':'On touch, or at the end if it misses',touch:'Only when it touches (a miss does nothing)',end:'At the end of its move (whoever is there)'}],arr:['Layout',{'':'All at one point',circle:'In a circle around it',line:'In a line going past it'}],life:['How long it stays',{'':'Plays once',dur:'Stays for a set time (loops)',end:'Stays until the skill ends'}],att:['Moving with it',{'':'Follows it',stay:'Stays where it appeared',lag:'Follows it with a delay'}],zone:['Appears',{stage:'Anywhere on the field',caster:'Around the caster',target:'Around the target'}]};
// "Becomes an ally": the Beast skills (type beast) the summon can turn into
Object.defineProperty(SELS,'beastId',{enumerable:true,get(){ const K=typeof SKILLS!=='undefined'?Object.values(SKILLS).filter(k=>k&&k.type==='beast').sort((a,b)=>String(a.id).localeCompare(String(b.id))):[];
  return ['Becomes an ally',Object.assign({'':'No: runs in, bites, leaves'},Object.fromEntries(K.map(k=>[k.id,k.id+' · '+(k.name||'beast')])))]; }});
// a summoning piece may set the ally's 4 skill slots for this skill (empty = the ally's own setting)
for(const [n,i] of [['us0',1],['us1',2],['us2',3],['us3',4]]) Object.defineProperty(SELS,n,{enumerable:true,get(){ const K=typeof SKILLS!=='undefined'?Object.values(SKILLS).filter(k=>k&&k.type!=='beast').sort((a,b)=>String(a.id).localeCompare(String(b.id))):[];
  return ['Ally skill '+i+' (this skill sets it)',Object.assign({'':'The ally\'s own setting','-':'Empty (no skill)','@owner':'Owner\'s skill '+i,'@own':'Its own T1–T4 pieces'},Object.fromEntries(K.map(k=>[k.id,k.id+' · '+(k.name||'')+(k.type==='combo'?' (combo)':'')])))]; }});
SELORD.usLv=['-2','-1','0','1','2','3']; for(const n of ['us0','us1','us2','us3']) SELORD[n]=null;
SELS.usLv=['Level of the skills set here',{'-2':'T1, or T2 if summoned at T3/T4','-1':'Summoner\'s level','0':'T1','1':'T2','2':'T3','3':'T4'}];
const TINT_PRESETS={'':'No colour change','#5ab4ff':'Ice blue','#4dff6a':'Poison green','#b06bff':'Violet','#ff3b3b':'Blood red','#ff8a2a':'Fire orange','#ffd23d':'Gold','#3dffc0':'Jade','#ff5fc8':'Pink','#ffffff':'White','#9aa4b4':'Silver grey','#4a1a7a':'Dark purple','#3a0a0a':'Dark blood','#101014':'Black shadow'};
// repeat: a piece (and its impact pieces) plays again rep times, repGap ms apart; each repeat picks its targets when it starts
for(const k in DEL){ const p=DEL[k].p; if(p.includes('rep')) continue; const i=p.indexOf('t'); p.splice(i<0?0:i+1,0,'rep','repGap'); }
const PRM={evMs:['Every … ms',200,DROP_MIN,10000,10],rep:['Repeat (times it plays)',1,1,20,1],repGap:['Delay between repeats ms',250,0,5000,10],nextWait:['Pause before the second move ms',0,0,3000,10],nextSpd:['Speed of the second move (0 = same as the first)',0,0,4000,10],nextCurve:['Curve of the second move px',60,0,400,5],chaseD:['Stop chasing after flying px (0 = never)',0,0,3000,10],chaseR:['Give up when the target is this far from the start px (0 = never)',0,0,3000,10],lag:['Follow delay ms',250,0,3000,10],stag:['Delay between targets ms',0,0,2000,10],tintS:['Colour strength %',70,0,100,5],tintW:['Keep the bright core white %',60,0,100,5],tintT:['Turns white above brightness %',45,1,99,1],t:['Start ms',0,0,10000,50],n:['Count',1,1,60,1],gap:['Gap ms (min)',0,0,3000,10],gapMax:['Gap max ms',0,0,5000,10],nMax:['Count max',1,1,60,1],hitT:['Impact at ms','',0,10000,10],inner:['Distance to centre px','',0,400,5],rr:['Random radius px',0,0,400,5],s:['Scale',1,0.1,5,0.1],dx:['Move X px',0,-400,400,5],dy:['Move Y px',0,-400,400,5],
 a:['Opacity',1,0,1,0.05],dur:['Duration ms',1500,100,10000,50],grow:['Grow each',0,0,2,0.05],speed:['Speed px/s',750,50,4000,10],curve:['Curve px',100,0,400,10],
 spread:['Spread °',30,0,180,1],r:['Radius px',70,0,400,5],area:['Count',1,1,40,1],spreadR:['Random radius px',110,0,400,5],spin:['Spin',4,-20,20,0.5],face:['Art points at °',0,-180,180,5],hold:['Wait before flying ms',300,0,5000,50],chain:['Jumps to more targets',0,0,10,1],range:['Max distance px',600,50,1500,10],share:['Damage share %',100,0,1000,5],imp:['Impacts (0 = no damage)',1,0,200,1],every:['ms between impacts',300,0,10000,10],touchR:['Touch radius px (0 = art size)',0,0,600,5],areaR:['Area radius px (empty = art size)','',10,600,5],tick:['Tick every ms',500,50,5000,50],hitsMax:['Max hits per enemy (0 = no limit)',0,0,200,1],nHit:['Hits per impact',1,1,50,1],nGap:['ms between those hits',200,0,5000,10],spc:['Spacing px',36,4,200,1],amp:['Curve size px',40,-300,300,5],waves:['Waves',2,0.5,12,0.5],flipSpd:['Flips per second',2,0.1,20,0.1],leash:['Leash to layer # (0 = off)',0,0,12,1],ldx:['Beside it: X px (right +)',0,-300,300,1],ldy:['Beside it: Y px (down +)',0,-300,300,1],wait:['Pause between jumps ms',80,0,3000,10],flinch:['Flinch chance % (0 = none)',0,0,100,5],flinchS:['Flinch seconds',0.33,0.05,5,0.05]};
Object.assign(PRM,{chopMs:['Swing time ms',220,60,3000,10],chopHold:['Stays after the chop ms',350,0,5000,10],chopFrom:['Starts at angle ° (0 = lying flat, − = raised)',0,-120,90,5],chopTo:['Ends at angle ° (90 = straight down)',90,0,200,5],
  uStr:['Ally strength % (its HP and attack, on top of its own stats)',100,10,1000,5],
  us0:['Ally skill 1 (this skill overrides)',''],us1:['Ally skill 2 (this skill overrides)',''],us2:['Ally skill 3 (this skill overrides)',''],us3:['Ally skill 4 (this skill overrides)',''],usLv:['Level of the skills set here','-2'],
  bites:['Bites (attacks) before it leaves',3,1,20,1],biteGap:['Pause between bites ms',150,0,3000,10],sumMax:['Leaves after ms at most',8000,1000,30000,100],bspd:['Run speed px/s',320,50,2000,10],
  rise:['Grows out of the ground ms (0 = appears at once)',0,0,3000,10],
  ghost:['Afterimages left behind (0 = none)',0,0,8,1],ghostGap:['Time between afterimages ms',35,10,200,5],ghostA0:['Nearest afterimage opacity %',60,0,100,5],ghostA1:['Oldest afterimage opacity %',10,0,100,5]});
// a layer's tick boxes go into one drop-down ("Options"), so they take one cell instead of a row each
function paramsWithMenu(pairs,path){ const f=[],c=[]; for(const [k,h] of pairs){ if(!h) continue; (CKS[k]?c:f).push(h); } if(!c.length) return f.join(''); const on=c.filter(h=>/ checked>/.test(h)).length;
  return f.join('')+`<details class="ckmenu" data-ckm="${path}"${CKOPEN.has(path)?' open':''}><summary>Options <b>${on?on+' on':'none on'}</b></summary><div class="ckpop">${c.join('')}</div></details>`; }
const CKOPEN=new Set();
// ---------- a piece's settings in named sections that open and close ----------
// Sections like an engine's inspector: each has a name that says what is inside and a short summary of what is set, so it
// need not be opened to be read. Optional features (colour, afterimages) show only their switch until turned on. A section
// you open or close stays that way; one you never touched opens when something in it is set, like "expand non-default".
const FGROUPS=[
  ['where','Where it appears',['from','fromAt','to','toAt','pos','chopAt','raw','arr','r','zone','goal','area','spreadR','range','spc','dx','dy','rr','stick','att','lag','leash','ldx','ldy']],
  ['time','Count and timing',['t','rep','repGap','stag','n','rndN','nMax','gap','gapMax','life','dur','hold','loop','hitT','impact','bites','biteGap','sumMax']],
  ['move','Movement',['speed','bspd','curve','multi','spread','converge','turn','face','still','inward','inner','spin','keep','then','next','nextWait','nextSpd','nextCurve','nextHit1','crawl','rndSpot','conv','chase','chaseD','chaseR','sw','chain','wait','shape','amp','waves','pass','touchR']],
  ['chop','Chop',['handle','chopFrom','chopTo','chopMs','chopHold']],
  ['look','Size and turning',['s','grow','rise','a','rot','fixed','yaw','mirror','flip','flipSpd']],
  ['colour','Colour',['tintM','tint','tintS','tintW','tintT']],
  ['ghost','Afterimages',['ghost','ghostGap','ghostA0','ghostA1']]];
const FG_OF={}; FGROUPS.forEach(([g,,ks])=>ks.forEach(k=>FG_OF[k]=g));
let FGOPEN={}; try{ FGOPEN=JSON.parse(localStorage.getItem('ws_fgopen')||'{}')||{}; }catch(e){}
function fgSummary(L,g,keys){ const set=k=>L[k]!=null&&L[k]!==''&&!(CKS[k]&&!+L[k]);
  if(g==='colour') return L.tintM==='bw'?'black and white':L.tint?(TINT_PRESETS[L.tint]||L.tint):'off';
  if(g==='ghost') return +L.ghost>0?L.ghost+' image'+(+L.ghost>1?'s':'')+' · '+(+L.ghostGap||35)+' ms · '+(L.ghostA0??60)+'→'+(L.ghostA1??10)+' %':'off';
  const n=keys.filter(set).length; return n?n+' set':'defaults'; }
function groupedParams(L,pairs,path){ const by={}, rest=[];
  for(const [k,h] of pairs){ if(!h) continue; const g=FG_OF[k]; if(g) (by[g]=by[g]||[]).push([k,h]); else rest.push([k,h]); }
  const sec=(g,name,items)=>{ if(!items||!items.length) return ''; const keys=items.map(x=>x[0]), sum=fgSummary(L,g,keys);
    const touched=FGOPEN[g]!=null, open=touched?FGOPEN[g]:(g==='where'||g==='chop'||(g==='colour'||g==='ghost'?sum!=='off':sum!=='defaults'));
    return `<details class="fgrp" data-fg="${g}"${open?' open':''}><summary><span>${esc(name)}</span><small>${esc(sum)}</small></summary><div class="fgbody">${items.map(x=>x[1]).join('')}</div></details>`; };
  return `<div class="fgtools"><button type="button" class="btn sm" data-fgall="1">Open all</button><button type="button" class="btn sm" data-fgall="0">Close all</button></div>`
    +FGROUPS.map(([g,name])=>sec(g,name,by[g])).join('')+sec('more','More',rest); }
const CKS={sw:'Switch to a new target when its enemy falls first (off = keeps flying to where the enemy fell)',nextHit1:'Also hit where the first move ends',raw:'Place by the art\'s anchor point (no fitting)',keep:'Keep its facing (goes round without turning, like the earth around the sun)',rndN:'Random count',multi:'Each to a different target',converge:'All converge on target',still:'Stay in place (no flight)',loop:'Loop for duration',turn:'Turn to face where it flies',pass:'Pass through (keeps flying and hits every enemy it touches; off = vanishes on the first enemy it hits)',stick:'Follows the target',conv:'Converge on the target',rndSpot:'Random spots instead of even',fixed:'Keep its shape while moving (never turns or switches direction; uses the catalogue picture and Turn the art once)',inward:'Inward: appear on the circle, then close in on the centre',crawl:'Crawls along the ground (instead of flying at body height)'};
const THEN={'':'Stay orbiting',fly:'Then fly to target',spread:'Then spread to targets'};

// Directional pieces: the game drew some pieces once per facing direction. dir 0 = south (toward the viewer), clockwise,
// evenly spaced in WORLD angle (screen y x2, as gang()). Sheet cell for direction g, frame k = g*n+k.
const dirEast=a=>3*a.dirs/4;
function dirOf(a,worldAng){ const d=a.dirs, st=2*Math.PI/d; return ((Math.round((worldAng-Math.PI/2)/st)%d)+d)%d; }
const worldOfScreen=r=>Math.atan2(Math.sin(r)*2,Math.cos(r)), scrOfWorld=w=>Math.atan2(Math.sin(w)*GSQ,Math.cos(w));
const GSQ=0.5; // the game's ground squash: screen y = world y x 0.5 (gang() uses 2*dy)
function mirDir(a,g,m){ const d=a.dirs; return m==='h'?(d-g)%d:m==='v'?((d/2-g)%d+d)%d:g; }
// ---- colour: "colorize" a piece (one hue for every pixel, brightness kept, the brightest core can stay white) ----
// The tinted sheet is made once per image + colour and cached. Alpha and the additive glow are untouched, so it keeps its light.
function hexHsv(hex){ const n=parseInt(String(hex).replace('#',''),16)||0, r=(n>>16&255)/255, g=(n>>8&255)/255, b=(n&255)/255, mx=Math.max(r,g,b), mn=Math.min(r,g,b), d=mx-mn;
  let h=0; if(d){ h=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4; h/=6; if(h<0) h+=1; } return [h,mx?d/mx:0,mx,[r*255,g*255,b*255]]; }
function hsv2rgb(h,s,v){ const h6=h*6, i=Math.floor(h6)%6, f=h6-Math.floor(h6), p=v*(1-s), q=v*(1-s*f), t=v*(1-s*(1-f));
  return i===0?[v,t,p]:i===1?[q,v,p]:i===2?[p,v,t]:i===3?[p,q,v]:i===4?[t,p,v]:[v,p,q]; }
// Recolour one frame (any colour). Bright colours: keep each pixel's brightness, take the colour's hue and saturation (white/grey
// colours give a white/grey glow), and keep the hottest core white. Dark colours (black, deep purple ...) cannot glow, because a glowing
// piece is added onto the picture: those frames are painted normally instead, in the colour, with the glow turned into opacity and
// the piece's own light kept as faint detail, so a black shade really looks black.
// black and white only: every pixel becomes pure black or pure white, with hard edges (no grey, no half-transparent pixels).
// In a glow sprite (drawn added on top) the near-black background stays empty and the dim glow turns black.
function blackWhite(p,th,add){ const cut=Math.max(1,Math.min(99,+th||45))*2.55;
  for(let i=0,n=p.length;i<n;i+=4){ const a=p[i+3]; if(!a) continue; const r=p[i],g=p[i+1],b=p[i+2], v=r>g?(r>b?r:b):(g>b?g:b), I=v*a/255;   // how bright it really looks
    const keep=add?I>=26:a>=77; p[i]=p[i+1]=p[i+2]=I>=cut?255:0; p[i+3]=keep?255:0; }
  return true; }
function colourise(p,t,add){ if(t.m==='bw') return blackWhite(p,t.th,add); const [H,St,Vt,T]=hexHsv(t.c), S=Math.max(0,Math.min(1,(t.s??70)/100)), Wk=Math.max(0,Math.min(1,(t.w??60)/100)), dark=Vt<0.5;
  const hi=hsv2rgb(H,St,dark?Math.min(1,Vt+0.45):1).map(x=>x*255), SB=Math.min(1,S*1.3), m=Math.sqrt(S), h6=H*6, hi6=Math.floor(h6)%6, hf=h6-Math.floor(h6);
  const T0=T[0],T1=T[1],T2=T[2],H0=hi[0],H1=hi[1],H2=hi[2];
  for(let i=0,n=p.length;i<n;i+=4){ if(!p[i+3]) continue; const r=p[i],g=p[i+1],b=p[i+2], v=r>g?(r>b?r:b):(g>b?g:b); if(!v&&!dark) continue;
    const vv=v/255, mn=(r<g?(r<b?r:b):(g<b?g:b))/255, core=mn>0.7?Math.min(1,(mn-0.7)/0.3):0;   // the white-hot core: all channels high
    if(!dark){ const sat=St*SB*(1-Wk*core), V=vv*255, pp=V*(1-sat), qq=V*(1-sat*hf), tt=V*(1-sat*(1-hf));   // hsv to rgb, inlined
      if(hi6===0){ p[i]=V; p[i+1]=tt; p[i+2]=pp; } else if(hi6===1){ p[i]=qq; p[i+1]=V; p[i+2]=pp; } else if(hi6===2){ p[i]=pp; p[i+1]=V; p[i+2]=tt; }
      else if(hi6===3){ p[i]=pp; p[i+1]=qq; p[i+2]=V; } else if(hi6===4){ p[i]=tt; p[i+1]=pp; p[i+2]=V; } else { p[i]=V; p[i+1]=pp; p[i+2]=qq; } }
    else { const det=0.35*vv*vv+Wk*core*0.6, o0=T0+(H0-T0)*det, o1=T1+(H1-T1)*det, o2=T2+(H2-T2)*det;
      p[i]=r+(o0-r)*m; p[i+1]=g+(o1-g)*m; p[i+2]=b+(o2-b)*m;
      if(add) p[i+3]=Math.min(255,Math.round(p[i+3]*1.5*Math.min(1,vv*2.2))); } }
  return dark; }
// tinted frames are made one frame at a time (only the frames that are drawn), kept in a small cache
const TINTS=new Map(), TINT_MAX=900; let TINT_T=0, TINT_USED=0, TINT_FREE=false; const TINT_BUDGET=6;
function tintCell(src,key,sx,sy,fw,fh,t,add){ const k=key+'|'+sx+','+sy+'|'+t.c+'|'+t.s+'|'+t.w+'|'+(t.m||'')+(t.m?t.th:''); let c=TINTS.get(k);
  if(c){ TINTS.delete(k); TINTS.set(k,c); return c.ok?c:null; }
  const t0=performance.now(); if(t0-TINT_T>12){ TINT_T=t0; TINT_USED=0; } if(TINT_USED>TINT_BUDGET&&!TINT_FREE) return 'wait';
  c=document.createElement('canvas'); c.width=fw; c.height=fh; const x=c.getContext('2d',{willReadFrequently:true}); x.drawImage(src,sx,sy,fw,fh,0,0,fw,fh);
  try{ const d=x.getImageData(0,0,fw,fh); c.dark=colourise(d.data,t,add); x.putImageData(d,0,0); c.ok=true; }catch(e){ c.ok=false; }
  TINTS.set(k,c); if(TINTS.size>TINT_MAX) TINTS.delete(TINTS.keys().next().value); TINT_USED+=performance.now()-t0; return c.ok?c:null; }
// ---------- warm-up: everything a skill draws is made ready before it plays ----------
// The first time a picture is drawn the browser must decode it and copy it to the graphics card, and a tinted piece needs its
// coloured copies made: on a first cast that showed as single frames of 25-70 ms. Before a skill plays, its pictures (beasts:
// both run and attack) are decoded and drawn once, invisibly, and the coloured copies of its tinted pieces are made for every
// frame of the right-facing view (others too while the cache has room). Rotation, mirroring and size cost nothing extra: the
// graphics card applies them while drawing, so turned copies are not kept.
function warmIds(layers){ const ids=new Set(), walk=a=>(a||[]).forEach(L=>{ if(!L) return; if(L.p&&AT[L.p]){ ids.add(L.p); for(const x of ['atk','stand','walk']){ const y=AT[L.p][x]; if(y&&AT[y]) ids.add(y); } } walk(L.hit); }); walk(layers); return [...ids]; }
function upload(im){ if(!im||!im.naturalWidth||im._up||typeof cx==='undefined') return; im._up=1; try{ cx.save(); cx.globalAlpha=0.004; cx.drawImage(im,0,0,1,1,0,0,1,1); cx.restore(); }catch(e){} }
const UPQ=[]; let upBusy=false;
function uploadSoon(im){ if(!im||im._up||!im.naturalWidth) return Promise.resolve(); return new Promise(r=>{ UPQ.push([im,r]); if(!upBusy){ upBusy=true;
  const step=()=>{ const t0=performance.now(); while(UPQ.length&&performance.now()-t0<8){ const [m,res]=UPQ.shift(); upload(m); res(); } if(UPQ.length) requestAnimationFrame(step); else upBusy=false; }; requestAnimationFrame(step); } }); }
// allies a skill summons: their look (beast sheet, NPC or hero sprite) and the pieces of every skill in their slots, so nothing decodes mid-fight
function allyWarm(layers){ const extra=[], ims=[], seen=new Set();
  const walk=a=>(a||[]).forEach(L=>{ if(!L) return; const K=(L.ally||L.beastId)?allyUnitDoc(L):null; if(K&&!seen.has(K.id)){ seen.add(K.id);
      if(K){ const B=beastCfg(K), kd=unitKind(B.p); if(kd==='beast'){ const src=allyTintSrc(L,B), x={p:B.p}; TINTK.forEach(k=>{ if(src[k]!=null) x[k]=src[k]; }); extra.push(x); } else if(kd==='npc') ims.push(enemyImg(B.p)); else if(kd==='hero') ims.push(casterImg(B.p));
        { const bK=biteDoc(B), bs=unitBasic(B); for(const X of [bK,bs&&bs.K]) if(X) try{ extra.push(...expandCombos(clone((X.tiers||[])[0]||[]))); }catch(e){} }
        const OWN=ownerSkills(null,typeof W!=='undefined'?W:null);
        unitSlots(B).forEach((sl,si)=>{ if(!sl) return; const SK=sl.id==='@owner'?OWN[si]:sl.id==='@own'?K:(typeof SKILLS!=='undefined'?SKILLS[sl.id]:null); if(!SK) return;
          const lv=typeof tier!=='undefined'?tier:0, ti=SK.type==='combo'?0:beastLevel(SK,sl.t>=0?sl.t:sl.t===-2?(lv>=2?1:0):lv);   /* only the level it will cast */
          if(ti>=0) try{ extra.push(...expandCombos(clone((SK.tiers||[])[ti]||[]))); }catch(e){} }); } }
    walk(L.hit); walk(L.kids); walk(L.then); });
  walk(layers); return {extra,ims}; }
function warmPics(layers,ims){ const pics=new Set(ims||[]); for(const id of warmIds(layers)){ const a=AT[id]; pics.add(img(id)); if(a.dax&&!a.src) pics.add(imgD(id)); }
  return Promise.all([...pics].map(im=>Promise.race([new Promise(r=>{ const go=()=>{ (im.decode?im.decode():Promise.resolve()).catch(()=>{}).then(()=>{ if(im._ok===false) im._ok=true; return uploadSoon(im); }).then(()=>r()); };
    if(im.complete&&im.naturalWidth) go(); else { im.addEventListener('load',go,{once:true}); im.addEventListener('error',()=>r(),{once:true}); } }),new Promise(r=>setTimeout(r,1500))]))); }
let WARM_CV=null; const WARM_Q=[]; let warmBusy=false;
function warmTints(layers,ms){ if(!WARM_CV){ WARM_CV=document.createElement('canvas'); WARM_CV.width=WARM_CV.height=8; }
  const jobs=[], walk=a=>(a||[]).forEach(L=>{ if(!L) return; const a0=L.p&&AT[L.p];
    if(a0&&(L.tint||L.tintM==='bw')){ const e={p:L.p}; dress(e,L); if(e.tint) for(const id of [L.p,a0.atk].filter(x=>x&&AT[x])){ const a=AT[id];
      const gs=a.one?[2]:a.bd?[2,1,3,0,4]:a.dax?[dirEast(a),...Array.from({length:a.dirs},(_,i)=>i).filter(i=>i!==dirEast(a))]:[undefined];
      gs.forEach((g,gi)=>{ for(let k=0;k<a.n;k++) jobs.push({id,k,g,t:e.tint,later:gi>0}); }); } }
    walk(L.hit); }); walk(layers);
  const now=jobs.filter(j=>!j.later), later=jobs.filter(j=>j.later).slice(0,Math.max(0,TINT_MAX-300-now.length));
  const run=(list,until)=>{ const c=WARM_CV.getContext('2d'); TINT_FREE=true; try{ while(list.length&&performance.now()<until){ const j=list.shift(); drawPiece(c,j.id,j.k,0,0,1,0,1,false,1,1,j.g,j.t); } } finally{ TINT_FREE=false; } };
  run(now,performance.now()+(ms||0)); WARM_Q.push(...now,...later);
  if(!warmBusy&&WARM_Q.length){ warmBusy=true; const step=()=>{ run(WARM_Q,performance.now()+6); if(WARM_Q.length) setTimeout(step,16); else warmBusy=false; }; setTimeout(step,0); } }
// sounds: the first one used to read the whole sound pack and decode it in the middle of a fight
function warmSnds(layers){ if(typeof loadSnd!=='function'||typeof layerSnd!=='function') return Promise.resolve(); const ids=new Set(), walk=a=>(a||[]).forEach(L=>{ if(!L) return; const id=layerSnd(L); if(id&&id!=='none') ids.add(id); walk(L.hit); }); walk(layers);
  return Promise.race([Promise.all([...ids].map(id=>Promise.resolve(loadSnd(id)).catch(()=>null))),new Promise(r=>setTimeout(r,1200))]); }
function warmLayers(layers,ms){ const A=allyWarm(layers), all=A.extra.length?[...layers,...A.extra]:layers; return Promise.all([warmPics(all,A.ims),warmSnds(all)]).then(()=>warmTints(all,ms)); }
// blend frames: between two pictures of a piece, the next one fades in (a game effect has 9-18 pictures a second)
let BLEND=(()=>{ try{ return localStorage.getItem('ws_blend')==='1'; }catch(e){ return false; } })();
function setBlend(on){ BLEND=!!on; try{ localStorage.setItem('ws_blend',on?'1':'0'); }catch(e){} }
function drawPiece(ctx,id,k,x,y,s=1,r=0,alpha=1,mid=false,fx=1,fy=1,g,tint){
  const a=AT[id]; if(!a) return; const im=img(id); if(!im.complete||!im.naturalWidth) return;
  k=((k%a.n)+a.n)%a.n; const G=a.dax?(((g??dirEast(a))%a.dirs)+a.dirs)%a.dirs:0; let src=im, i=k, cols=a.cols;
  if(a.dax){ if(G===dirEast(a)) cols=EAST[id]?(a.ec||a.cols):a.cols, i=EAST[id]?k:G*a.n+k; else { const d=imgD(id); if(!d._ok) return; src=d; i=G*a.n+k; } }
  let sx=(i%cols)*a.fw, sy=Math.floor(i/cols)*a.fh, add=a.add; const ax=a.dax?a.dax[G]:a.ax, ay=a.dax?a.day[G]:a.ay;
  if(a.bd){ const B=g==null?2:Math.max(0,Math.min(4,g|0)); if(g==null) fx=-(fx||1); sx=k*a.fw; sy=B*a.fh; if(a.one){ sy=0; fx=-fx; } }   // a beast: one row per view; no view given = side view facing right. The game pack's (one) have a single row, drawn facing right
  if(a.x0||a.y0){ sx+=a.x0||0; sy+=a.y0||0; }
  if(!(alpha>0.004)) return;
  { const w=a.fw/a.s*s, h=a.fh/a.s*s, R=Math.max(w,h)*Math.max(1,Math.abs(fx||1),Math.abs(fy||1)), cw=ctx.canvas.width, ch=ctx.canvas.height;   // off the picture: nothing to draw
    if(ctx===cx&&(x+R<0||y+R<0||x-R>cw||y-R>ch)) return; }
  if(tint&&tint.c){ const tc=tintCell(src,id+(src===im?'':'#d'),sx,sy,a.fw,a.fh,tint,a.add); if(tc==='wait') return; if(tc){ src=tc; sx=0; sy=0; if(tc.dark) add=false; } }
  ctx.save(); ctx.globalAlpha=alpha; if(add) ctx.globalCompositeOperation='lighter';
  ctx.translate(x,y); if(r) ctx.rotate(r); if(fx!==1||fy!==1) ctx.scale(fx||0.001,fy||0.001);
  const w=a.fw/a.s*s, h=a.fh/a.s*s; ctx.drawImage(src,sx,sy,a.fw,a.fh,mid?-w/2:-ax*s,mid?-h/2:-ay*s,w,h); ctx.restore();
}
const lenMs=id=>{const a=AT[id]; return a? a.n*a.ms : 500;};
// When a piece leaves the picture (e.end is when its move ends and its damage is settled). A piece always shows its whole art: one
// that lands, touches somebody or loses the unit it follows before that stays where it is until its art has played once. A piece that
// goes on (second move, way back, next jump) leaves when it does (a jump: at hop), and its art carries on in that next flight (a0 = when the art began).
function goesOn(e){ let c=e; while(c.lead) c=c.lead; return !!c.goBack||(!!c.cont&&!c.gone); }
function artEnd(e){ if(e.lead&&!goesOn(e)) return Math.max(artEnd(e.lead),(e.a0??e.t)+lenMs(e.p)); const c=e.lead||e; return c.jump===1?Math.max(e.end,c.hop):!e.p||e.beast||e.end==null||goesOn(e)?e.end:Math.max(e.end,(e.a0??e.t)+lenMs(e.p)); }
function fitDraw(ctx,id,now,W,H,still,rot,mir,g,tint){
  const a=AT[id]; ctx.clearRect(0,0,W,H); if(!a) return;
  const turned=Math.abs(+rot||0)===90, w0=a.fw/a.s, h0=a.fh/a.s, w=turned?h0:w0, h=turned?w0:h0, sc=Math.min(1.4,(W-8)/w,(H-8)/h);
  const k=still?Math.floor(a.n/2):Math.floor(now/a.ms)%a.n;
  if(a.one&&!+rot&&!mir){ const v=a.vis, z=Math.min(1.4,(W-8)/(v[2]-v[0]),(H-12)/(v[3]-v[1])); drawPiece(ctx,id,k,W/2-(v[0]+v[2])/2*z,H-6-v[3]*z,z,0,1,false,1,1,undefined,tint); return; }   // its cells are wide for the attack: fit the body
  if(a.dax&&g!=null){ drawPiece(ctx,id,k,W/2,H/2,sc,0,1,true,1,1,g,tint); return; }
  if(+rot||mir){ drawPiece(ctx,id,k,W/2,H/2,sc,(+rot||0)*Math.PI/180,1,true,mir==='h'?-1:1,mir==='v'?-1:1,undefined,tint); return; }
  drawPiece(ctx,id,k,(W-w*sc)/2+a.ax*sc,(H-h*sc)/2+a.ay*sc,sc,0,1,false,1,1,undefined,tint);
}

// ---------- stage engine ----------
const cv=$('#stage'), cx=cv.getContext('2d');
const CASTER={x:200,y:300}, START={x:110,y:300}, RUN_PX=340, MELEE_REACH=80;
// the ground spot: where the player clicked on the stage; if not set, the point at the skill's range from the caster toward the target
let SPOT=null;
function spotPt(){ if(SPOT) return {x:SPOT.x,y:SPOT.y}; const R=(APP&&APP.reach)||400, t=(typeof MAIN!=='undefined'&&MAIN)||{x:CASTER.x+R,y:CASTER.y}, vx=t.x-CASTER.x, vy=(t.y-CASTER.y)*2, l=Math.hypot(vx,vy)||1;
  return {x:Math.min(880,Math.max(20,CASTER.x+vx/l*R)),y:Math.min(425,Math.max(60,CASTER.y+vy/l*R/2))}; }
function drawSpot(){ const p=spotPt(); cx.save(); cx.strokeStyle=SPOT?'rgba(255,214,107,.9)':'rgba(255,255,255,.35)'; cx.lineWidth=1.5; cx.setLineDash([5,4]); cx.beginPath(); cx.ellipse(p.x,p.y,22,11,0,0,7); cx.stroke(); cx.setLineDash([]); cx.beginPath(); cx.moveTo(p.x-6,p.y); cx.lineTo(p.x+6,p.y); cx.moveTo(p.x,p.y-3); cx.lineTo(p.x,p.y+3); cx.stroke(); cx.restore(); }
function usesSpot(ls){ return (ls||[]).some(L=>L&&(L.from==='spot'||L.to==='spot'||usesSpot(L.hit))); }
const HOMES=[{x:640,y:295},{x:575,y:205},{x:740,y:355}], ELOOKS=['E09','E05','E02'], ZONE0={x0:420,x1:870,y0:160,y1:415};
const TG=[]; let nextEnemy=0;
function freeSpot(){ let best=null,bd=-1; for(let k=0;k<40;k++){ const p={x:ZONE0.x0+20+Math.random()*(ZONE0.x1-ZONE0.x0-40),y:ZONE0.y0+15+Math.random()*(ZONE0.y1-ZONE0.y0-30)};
  const d=Math.min(1e9,...TG.map(q=>Math.hypot(q.home.x-p.x,(q.home.y-p.y)*2))); if(d>bd){ bd=d; best=p; } if(d>110) break; } return best; }
function addEnemy(home,look){ const h=home||freeSpot(), ids=Object.keys(typeof ENEMIES!=='undefined'?ENEMIES:{});
  const q={x:h.x,y:h.y,home:{...h},i:nextEnemy++,hp:BS.hp,max:BS.hp,state:'stand',st:performance.now(),goal:null,wait:0,look:look||(ids.length?ids[Math.floor(Math.random()*ids.length)]:ELOOKS[TG.length%3]),alpha:0,res:{},fx:{rd:{}}};
  rollRes(q); TG.push(q); return q; }
function removeEnemy(){ if(TG.length<=1) return; const q=TG.pop(); PH=PH.filter(h=>h.q!==q); if(MAIN===q) MAIN=pickMain(CASTER); }
let MAIN=null, PHASE='idle', lastNow=0;
const BS={crit:25,critd:200,aspd:81,atk:100,hp:1000,rmin:0,rmax:50,beh:'wander',inst:'',hpRegen:0.5,mp:500,mpRegen:1};
const RES=[['phys','Physical','#d8d2c0'],['ice','Ice','#7fc8ff'],['fire','Fire','#ff7a3c'],['light','Lightning','#f4e36b'],['poison','Poison','#7be07b']];
const EL_DT={'Kim':'phys','Mộc':'poison','Thủy':'ice','Hỏa':'fire','Thổ':'light'};
// Damage types are the elements and sub types. Each has the resistance that reduces it and a status it can cause on hit.
const TYPE_DEF={'Kim':{res:'phys',fx:{kind:'flinch',chance:10,secs:0.33}},'Mộc':{res:'phys',fx:{kind:'none'}},'Thủy':{res:'ice',fx:{kind:'slow',chance:30,pct:30,secs:2}},
 'Hỏa':{res:'fire',fx:{kind:'none'}},'Thổ':{res:'phys',fx:{kind:'none'}},'Lôi':{res:'light',fx:{kind:'paralyze',chance:10,secs:1}},'Phong':{res:'phys',fx:{kind:'slow',chance:30,pct:30,secs:2}},
 'Băng':{res:'ice',fx:{kind:'frost',chance:50,pct:50,secs:3}},'Độc':{res:'poison',fx:{kind:'poison',chance:100,pct:100,ticks:6,secs:3.3}}};
const LEGACY_T={phys:{res:'phys',fx:{kind:'none'}},ice:{res:'ice',fx:{kind:'none'}},fire:{res:'fire',fx:{kind:'none'}},light:{res:'light',fx:{kind:'none'}},poison:{res:'poison',fx:{kind:'poison',chance:100,pct:100,ticks:6,secs:3.3}}};
const FXKINDS={none:'None',flinch:'Flinch (hurt pose, stops briefly)',slow:'Slow',paralyze:'Paralyze (stun)',frost:'Frost (cuts HP and MP regen and healing received)',poison:'Poison over time'};
let DTYPES={};
function typeInfo(t){ return DTYPES[t]||TYPE_DEF[t]||LEGACY_T[t]||LEGACY_T.phys; }
function fxMig(f){ if(f&&f.kind==='stagger') f.kind='flinch'; return f; }
function setTypes(list){ DTYPES={}; for(const x of list||[]){ const d=TYPE_DEF[x.id]||{res:'phys',fx:{kind:'none'}}; DTYPES[x.id]={res:x.res||d.res,hex:x.hex,fx:fxMig(Object.assign({},d.fx,x.fx||{}))}; } }
let GHIT={};
function rollRes(q){ q.mpMax=BS.mp; q.mp=BS.mp; q.rg=0; q.res={}; for(const [k] of RES) q.res[k]=Math.round(BS.rmin+Math.random()*Math.max(0,BS.rmax-BS.rmin)); q.fx={rd:{}}; }
const STAT={dmg:0,hits:0,per:{},kills:0,dot:0};
let FT=[], PH=[];
let inst=[], tStart=0, playing=false, speed=1, playLayers=null, waitTimer=0;
function sched(fn,t){ const e={kind:'ev',t,fn}; inst.push(e); return e; }
// In-page questions (instead of the browser's own prompt and confirm boxes).
function askBox(q,{value=null,ok='Save',no='Cancel'}={}){ return new Promise(res=>{ const d=document.getElementById('ask'), inp=document.getElementById('askIn');
  document.getElementById('askQ').textContent=q; document.getElementById('askOk').textContent=ok; document.getElementById('askNo').textContent=no;
  inp.hidden=value==null; if(value!=null) inp.value=value; d.returnValue='';
  d.onclose=()=>{ d.onclose=null; res(d.returnValue==='ok'?(value==null?true:inp.value.trim()):(value==null?false:null)); };
  inp.onkeydown=e=>{ if(e.key==='Enter'){ e.preventDefault(); d.close('ok'); } };
  d.showModal(); if(value!=null){ inp.focus(); inp.select(); } else document.getElementById('askOk').focus(); }); }
const askText=(q,v)=>askBox(q,{value:v||''}), askYes=(q,ok='Leave',no='Stay')=>askBox(q,{ok,no});
// Orbit radius. "r" is the distance from the centre to the piece's middle. "inner" (distance to centre) instead fixes the gap
// between the centre and the piece's near end, whatever the piece's length or scale: radius = inner + half the piece's depth
// along the radius (its half-length when it is turned to point along the radius, its half-width when it lies along the ring).
function orbitHalf(L,s){ const A=AT[L.p]; if(!A||A.ar==null) return 30*s; const rot=Math.abs(+(A.dax&&!+L.keep?L.yaw:L.rot)||0)%180;
  const h=(A.dax&&!+L.keep)?(rot===90?A.ar:A.vr/GSQ):(A.ar+A.vr)/2; return h*s; }
function orbitR(L,s){ if(L.inner!=null&&L.inner!=='') return Math.max(0,+L.inner)+orbitHalf(L,s); return +v(L,'r')||70; }
// Orbit rings: one per centre + piece kind (+ radius and spin). The ring turns on one clock; its live pieces sit at equal
// spacing and glide (RING_EASE ms) to new places when pieces join or leave, so they never overlap or jump.
let RINGS=new Map(); const RING_EASE=350;
ringOf.n=0;
function ringOf(CC,p,R,spin,t){ let m=RINGS.get(CC); if(!m){ m={}; RINGS.set(CC,m); } const k=p+'|'+R+'|'+spin; return m[k]||(m[k]={t0:t,mem:[],key:'',spin}); }
function ringPh(q,T){ if(q.phT==null) return q.phTo; const u=Math.min(1,Math.max(0,(T-q.phT)/RING_EASE)), e=u*u*(3-2*u); return q.phFrom+(q.phTo-q.phFrom)*e; }
function ringAngle(rg,e,T){
  if(rg.mem.length>64) rg.mem=rg.mem.filter(q=>q.end>T);
  const live=rg.mem.filter(q=>T>=q.t&&T<q.end), key=live.map(q=>q.rid).join(',');
  if(key!==rg.key&&live.length){ rg.key=key; const m=live.length, TAU=2*Math.PI;
    live.forEach((q,i)=>{ const to=i/m*TAU; if(q.phTo==null){ q.phTo=to; q.phT=null; return; }
      const cur=ringPh(q,T), d=((to-cur)%TAU+TAU*1.5)%TAU-TAU/2; q.phFrom=cur; q.phTo=cur+d; q.phT=T; }); }
  if(e.phTo==null) e.phTo=0;
  return (T-rg.t0)/1000*rg.spin+ringPh(e,T);
}
const v=(L,k)=>L[k]??PRM[k]?.[1];
function spawn(L,t0,ctx){ const RP=Math.min(20,Math.max(1,Math.round(+(L&&L.rep)||1)));
  if(RP>1&&!ctx._rep){ const g=Math.max(0,+v(L,'repGap')); for(let r=0;r<RP;r++){ const c2=Object.assign({},ctx,{_rep:1}); if(r===0) spawn(L,t0,c2); else sched(()=>spawn(L,t0+r*g,c2),t0+r*g); } return; }
  const i0=inst.length, prevSD=SD; SD=ctx.sc||null; spawn0.fromU=null; try{ spawn0(L,t0,ctx); } finally{ SD=prevSD; } if(ctx.sc) for(let k=i0;k<inst.length;k++){ inst[k].sc=ctx.sc; if(ctx.sc.me&&ctx.sc.me.face!=null&&inst[k].faceW==null) inst[k].faceW=ctx.sc.me.face; } const fromQ=spawn0.fromU||(L.from==='target'&&(ctx.tg||MAIN)&&(ctx.tg||MAIN).home?(ctx.tg||MAIN):null); if(fromQ) for(let k=i0;k<inst.length;k++) if(inst[k].move) inst[k].skipQ=fromQ; const SN=layerSnd(L); for(let k=i0;k<inst.length;k++){ const e=inst[k]; if(e.p&&!('snd' in e)) e.snd=SN; if(e.p&&!e.L){ e.L=L; e.R=resolveDmg(L,!!ctx.child); e.FR=resolveFriend(L); if(e.leg1){ e.R0=e.R; e.FR0=e.FR; const t1=X=>X&&(X.on==='end'?null:Object.assign({},X,{on:'touch'})); e.R=t1(e.R); e.FR=t1(e.FR); } } dress(e,L); } }
function shapeFn(sh,w){ const T=2*Math.PI;
  return sh==='arc'?q=>[Math.sin(Math.PI*q),0]:sh==='sine'?q=>[Math.sin(T*w*q),0]:sh==='cosine'?q=>[(1-Math.cos(T*w*q))/2,0]:sh==='zigzag'?q=>[(2/Math.PI)*Math.asin(Math.sin(T*w*q)),0]:sh==='spiral'?q=>[Math.sin(T*w*q),(1-Math.cos(T*w*q))*0.5]:null; }
// the colour settings of a piece or an ally as the drawing uses them; null = its own colours
function tintOf(o){ return o&&(o.tint||o.tintM==='bw')?{c:o.tint||'#ffffff',s:o.tintS!=null&&o.tintS!==''?+o.tintS:70,w:o.tintW!=null&&o.tintW!==''?+o.tintW:60,m:o.tintM==='bw'?'bw':'',th:o.tintT!=null&&o.tintT!==''?+o.tintT:45}:null; }
const tintStr=t=>t?[t.c,t.s,t.w,t.m,t.th].join(','):'', tintParse=s=>{ if(!s) return undefined; const [c,sat,w,m,th]=s.split(','); return {c,s:+sat,w:+w,m:m||'',th:+th||45}; };
function dress(e,L){
  const tn=e.p&&tintOf(L); if(tn) e.tint=tn;
  if(e.p&&+L.ghost>0){ e.ghost=Math.min(8,+L.ghost|0); e.ghostGap=Math.max(10,+L.ghostGap||35); e.ghostA0=Math.max(0,Math.min(100,L.ghostA0!=null&&L.ghostA0!==''?+L.ghostA0:60)); e.ghostA1=Math.max(0,Math.min(100,L.ghostA1!=null&&L.ghostA1!==''?+L.ghostA1:10)); }
  if(e.p&&+L.rot) e.rot=+L.rot; if(e.p&&+L.yaw) e.yaw=+L.yaw; if(e.p&&+L.fixed) e.fixed=1; if(e.p&&L.mirror) e.mir=L.mirror;
  if(L.flip&&e.p){ e.flip=L.flip; e.flipSpd=+v(L,'flipSpd'); }
  if(!e.move||e.shaped||!L.shape||L.shape==='line') return;
  const f=shapeFn(L.shape,+v(L,'waves')); if(!f) return; const m0=e.move, P0=m0(0), P1=m0(1), cx0=P1[0]-P0[0], cy0=P1[1]-P0[1], len=Math.hypot(cx0,cy0); if(len<20) return;
  const ux=cx0/len, uy=cy0/len, nx=uy, ny=-ux, amp=+v(L,'amp'), env=L.shape==='arc'||L.shape==='cosine'?(q=>1):(q=>Math.min(1,q*6,(1-q)*6));
  const pt=u=>{ const r=m0(u), q=Math.max(0,Math.min(1,((r[0]-P0[0])*ux+(r[1]-P0[1])*uy)/len)), [a,b]=f(q), k=amp*env(q); return [r[0]+nx*a*k+ux*b*k*-1, r[1]+ny*a*k+uy*b*k*-1, r[2]]; };
  e.move=u=>{ const p=pt(u), u2=Math.min(1,u+0.004), p2=u2>u?pt(u2):pt(Math.max(0,u-0.004)), dx=(u2>u?1:-1)*(p2[0]-p[0]), dy=(u2>u?1:-1)*(p2[1]-p[1]); return [p[0],p[1],Math.hypot(dx,dy)>0.01?Math.atan2(dy,dx):p[2]]; };
  e.shaped=1; }
// every frame, after a piece has started: its companions join it, and it drops its pieces, counted from when it first started, so a second
// move, a way back or a next jump keeps the beat
function companions(T){ for(const e of inst.slice()){ const L=e.L, a0=e.a0??e.t; if(!e.p||e.beast||!L||!L.hit||T<e.t) continue;
  if(!e.joined){ e.joined=1; for(const h of L.hit) if(isRide(h)&&h.p) inst.push(rideOn(e,h)); }
  L.hit.forEach((h,i)=>{ if(!isDrop(h)||!h.p) return; const D=e.drops||(e.drops={}), gap=dropGap(h); if(D[i]==null) D[i]=Math.floor((e.t-a0)/gap)+1;
    while(D[i]<=DROP_MAX&&a0+D[i]*gap<=Math.min(T,e.end)){ const t=a0+D[i]++*gap; if(Math.random()*100>=hitPct(h)) continue; const at=groundOf(e,t), i0=inst.length;
      spawn(Object.assign({},h,{from:'',fromAt:''}),t,{src:at,tg:!h.to&&FLIERS.includes(h.d)?undefined:at,child:1,drop:1,sc:e.sc}); for(let k=i0;k<inst.length;k++) inst[k].dropped=1; } }); } }
function rideOn(e,L){ const ox=+L.ldx||0, oy=+L.ldy||0, c={lead:e,ox,oy,L,R:{type:'single',x:0,on:''},FR:null,shaped:1,p:L.p,t:e.t,a0:e.a0,end:e.end,s:+v(L,'s')||1,a:+v(L,'a'),loopAnim:true,dir:e.dir,centre:e.centre,turn:+L.turn?1:0,face:+L.face||0,follow:e.follow,ground:e.ground,fade:e.fade,fadeIn:e.fadeIn,snd:layerSnd(L)};
  for(const k of ['sc','faceW','dropped']) if(e[k]!=null) c[k]=e[k];
  if(e.move) c.move=u=>{ const r=e.move(u); return [r[0]+ox,r[1]+oy,r[2],r[3]]; }; else { c.x=e.x+ox; c.y=e.y+oy; }
  dress(c,L); return c; }
// the spot on the ground under a piece at time t (a companion: beside the spot under the piece it follows)
function groundOf(e,t){ let c=e, ox=0; while(c.lead){ ox+=c.ox; c=c.lead; } const u=Math.min(1,Math.max(0,(t-c.t)/Math.max(1,c.end-c.t)));
  if(c.move){ const r=c.move(u); if(c.L&&c.L.d==='sky'){ const l=c.move(1); return {x:l[0]+ox,y:l[1]+10}; } return {x:r[0]+ox,y:c.ground?r[1]:r[1]+(c.alt?c.alt(u):35)}; }
  if(c.chop){ const p=chopTip(c.chop,t-c.t); return {x:p.x+ox,y:p.y+25}; }
  return c.gp?{x:c.gp.x+ox,y:c.gp.y}:{x:c.x+ox,y:c.y}; }
const nowT=()=>playing?(performance.now()-tStart)*speed:0;
// ---------- sides: who casts, who are its foes and mates ----------
// The workshop has one side (the hero, its allies, the enemies). The arena runs many casters at once: each spawn carries its side
// (ctx.sc), every piece keeps it (e.sc), and damage, heals, buffs and anchors read it. No side = the workshop's hero.
let SD=null;
const DEFSIDE={get me(){ return CASTER; },get T(){ return TG; },get main(){ return MAIN; },foesAlive(){ const a=TG.filter(alive); return a.length?a:TG; },
  matesAlive(){ return liveAllies(); },mates(){ return friends(); },get info(){ return DMG_OF(); },get atk(){ return BS.atk; }};
const defSide=()=>DEFSIDE, SD0=S=>S===DEFSIDE?null:S, sideOf=e=>(e&&e.sc)||DEFSIDE;
function spawn0(L,t0,ctx){
  if(!L||!L.p||!L.d) return; const S=SD||defSide(); L=oldBack(L); if(OLDMOVES.includes(L.d)) L=toShow(L);
  for(const k of ['from','to']) if(L[k]==='eachE'||L[k]==='eachA'){ const list=L[k]==='eachE'?S.foesAlive():S.matesAlive(), sg=+v(L,'stag')||0;
    if(!list.length){ spawn0(Object.assign({},L,{[k]:'caster'}),t0,ctx); return; }
    list.forEach((q,i)=>spawn0(Object.assign({},L,{[k]:'_u'+k}),t0+i*sg,Object.assign({},ctx,{['u'+k]:q}))); return; }
  const rint=(a,b)=>a+Math.floor(Math.random()*(Math.max(a,b)-a+1));
  const n0=Math.max(1,(L.d==='wall'&&L.n==null)?5:(+v(L,'n')||1)), n=L.rndN&&L.d!=='sky'?rint(n0,+L.nMax||n0):n0;
  const t=t0+(+v(L,'t')||0), gap=+v(L,'gap')||0, s=+v(L,'s')||1, al=+v(L,'a');
  const area0=Math.max(1,+L.area||1), AREA=L.rndN&&L.d==='sky'?rint(area0,+L.nMax||area0):area0;
  const gmax=Math.max(gap,+L.gapMax||0), RR=+L.rr||0, NN=Math.max(n,AREA);
  const TT=[0]; for(let i=1;i<NN;i++) TT.push(TT[i-1]+gap+Math.random()*(gmax-gap));
  const jit=()=>{ if(!RR) return {x:0,y:0}; const a=Math.random()*Math.PI*2, r=RR*Math.sqrt(Math.random()); return {x:Math.cos(a)*r,y:Math.sin(a)*r*0.5}; };
  const dx=+L.dx||0, dy=+L.dy||0, sp=Math.max(50,+v(L,'speed')||750);
  // generic anchors: from = where it starts or is centred, to = where it aims or is placed (caster, target or the ground spot)
  const AN=(k,at)=>shifted(anchorOf(k,ctx),at);
  // where it starts and where it aims, picked once per layer. A piece never starts on the enemy it aims at (it could not hit it):
  // when both land on the same unit, the random / nearest one is picked again among the others (or it starts from the caster).
  const PICK=['rndE','nearE','ally','allyLow']; let toU=L.to?anchorOf(L.to,ctx):(ctx.tg||S.main), frU=L.from?anchorOf(L.from,ctx):null;
  if(frU&&toU&&frU===toU&&frU.home&&L.d!=='show'){ if(PICK.includes(L.from)) frU=anchorOf(L.from,ctx,toU)||S.me; else if(PICK.includes(L.to)){ const o=anchorOf(L.to,ctx,frU); if(o) toU=o; } }
  const CC=frU?shifted(frU,L.fromAt):shifted(ctx.drop?ctx.src:S.me,L.fromAt), src=frU?shifted(frU,L.fromAt):shifted(ctx.src||S.me,L.fromAt), tg=shifted(toU,L.d==='show'?'':L.toAt), onCaster=CC===S.me;
  const unitOf=u=>u&&(u.unit||u), stickQ=pt=>{ const u=unitOf(pt); return u&&(u.home||u===S.me)?(u===S.me?null:u):(L.to==='spot'||L.to==='caster')?null:(q=>q&&Math.hypot(q.x-pt.x,(q.y-pt.y)*2)<=60?q:null)(nearT(pt)); };   // a point sticks to an enemy only if it is on one
  const fromU=unitOf(CC); spawn0.fromU=fromU&&fromU.home&&S.T.includes(fromU)?fromU:null;
  const I0=inst.length;
  const swOn=switchOn(L);
  const chaseOn=L.chase==='yes'||(L.chase!=='no'&&CHASERS.includes(L.d));
  // a live aim point on a unit: read every frame; frozen once the piece has flown chaseD px, the unit leaves chaseR px around the start, or falls
  const aimAt=(u,ox,oy,start,org,force)=>{ let U=u&&(u.unit||u); if((!chaseOn&&!force)||!U||!(U.home||U===S.me)) return {x:u.x+ox,y:u.y+oy};
    const dMax=+L.chaseD||0, aR=+L.chaseR||0, o0=org?{x:org.x,y:org.y}:null; let fz=null;
    const far=()=>dMax&&Math.max(0,nowT()-start)*sp/1000>=dMax; let given=false;
    const lost=()=>swOn&&!given&&!alive(U)&&S.T.includes(U);
    // with "switch to a new target" on, an enemy that falls before the piece arrives is replaced by the living enemy nearest to it (still inside the chase area);
    // a piece already on its way must turn from where it is, so only `reaim` (or a piece just being made) calls this
    const next=()=>{ if(!lost()) return false; const n=far()?null:S.T.filter(q=>alive(q)&&q!==U&&q!==frU&&!(aR&&o0&&gdist(q,o0)>aR)).reduce((b,q)=>!b||gdist(q,U)<gdist(b,U)?q:b,null);
      if(!n){ given=true; return false; } U=n; u=n; fz=null; return true; };
    const pt=()=>{ if(fz) return fz; const c={x:u.x+ox,y:u.y+oy}, out=far()||(aR&&o0&&gdist(U,o0)>aR); if(out) given=true; if(out||!alive(U)) fz=c; return c; };
    next();
    return {get x(){ return pt().x; },get y(){ return pt().y; },lost,next}; };
  // a piece that chases `to`: when it sets off, when it lands and how fast it flies (see `reaim`)
  const chases=(e,to,launch,v0)=>{ if(to&&to.next){ e.aimer=to; e.launch=launch; e.land=e.end; e.spd=v0||sp; } return e; };
  const hit1=(start,pt,own)=>{ if(L.hit&&L.hit.length) { const ev=sched(()=>{ if(own&&own.gone) return; pickHits(L.hit).forEach(h=>spawn(h,ev.t,{src:pt,tg:pt,child:1,sc:SD0(S)})); },start); if(own) due(own,ev); } };
  const chainFrom=(pt,cnt,start)=>{ let at0=null; const leave=()=>({x:pt.x,y:pt.y-35});   // the first jump leaves from where the piece landed
    let cur=leave(), tt=start, last=null; const wt=+v(L,'wait'), seen=[];
    const here=nearT(pt); if(Math.hypot(here.x-pt.x,here.y-pt.y)<90) seen.push(here);
    for(let k=0;k<cnt;k++){ let pool=S.T.filter(q=>!seen.includes(q)); if(!pool.length){ seen.splice(0,seen.length-1); pool=S.T.filter(q=>!seen.includes(q)); } if(!pool.length) break;   // nobody else to jump to
      const nx=pool.reduce((b,q)=>Math.hypot(q.x-cur.x,q.y-35-cur.y)<Math.hypot(b.x-cur.x,b.y-35-cur.y)?q:b,pool[0]), to={x:nx.x,y:nx.y-35}, from=k?{...cur}:{get x(){ return (at0||leave()).x; },get y(){ return (at0||leave()).y; }};
      const dur=Math.max(120,Math.hypot(to.x-from.x,to.y-from.y)/sp*1000), ang=Math.atan2(to.y-from.y,to.x-from.x), st=tt+wt;
      inst.push({p:L.p,t:st,a0:start+wt,end:st+dur,s,a:al,move:u=>{ if(!k&&!at0&&u>0) at0=leave(); return [from.x+(to.x-from.x)*u,from.y+(to.y-from.y)*u,ang]; },dir:true,loopAnim:true,turn:turnOf(L),face:+L.face||0});
      if(last) last.hop=st; last=inst[inst.length-1]; last.jump=1; hit1(st+dur,{x:nx.x,y:nx.y}); seen.push(nx); cur=to; tt=st+dur; }
    if(last) last.jump=2; return last; };   // 2 = the last jump: a returning piece starts back from there
  const NX=nextOn(L), RET=returnsOn(L);
  const hitAt=(start,pt,force,mine)=>{ if(NX&&!force&&!+L.nextHit1) return; const own=mine||inst.slice(I0).reverse().find(e=>e.move&&Math.abs(e.end-start)<1.5); if(own&&L.impact==='touch') return; hit1(start,pt,own); const c=+L.chain||0; if(c>0&&L.d!=='chain'&&DEL[L.d]&&DEL[L.d].p.includes('chain')){ const k0=inst.length; if(!chainFrom(pt,c,start)||!own) return; due(own,...inst.slice(k0)); own.jump=1; own.hop=start+(+v(L,'wait')); } };
  const travel=(from,to,start,opt={})=>{
    const dist=Math.hypot(to.x-from.x,to.y-from.y)||1, dur=opt.dur||Math.max(120,dist/sp*1000);
    inst.push({p:L.p,t:start,end:start+dur,s,a:al,move:u=>{ const fx=from.x, fy=from.y, tx=to.x, ty=to.y, ddx=tx-fx, ddy=ty-fy;
      if(opt.curve){const cxp=fx+ddx/2+opt.curve.x, cyp=fy+ddy/2+opt.curve.y, q=1-u;
        return [q*q*fx+2*q*u*cxp+u*u*tx, q*q*fy+2*q*u*cyp+u*u*ty, Math.atan2(2*q*(cyp-fy)+2*u*(ty-cyp),2*q*(cxp-fx)+2*u*(tx-cxp))];}
      return [fx+ddx*u, fy+ddy*u, Math.atan2(ddy,ddx)];},dir:true,loopAnim:true,turn:L.turn?1:0,face:+L.face||0});
    const me=chases(inst[inst.length-1],to,start);
    if(opt.lift) me.alt=u=>35-2*u*(1-u)*opt.curve.y;   // its bend is height, not a way round
    if(!opt.noHit) hitAt(start+dur,{get x(){ return to.x; },get y(){ return to.y+35; }},0,me);
    return dur;
  };
  const flight=(start,hold,dur,path,land,to)=>{ const tot=hold+dur;
    inst.push({p:L.p,t:start,end:start+tot,s,a:al,move:u=>{const tt=u*tot; return tt<hold?path(0):path(Math.min(1,(tt-hold)/dur));},dir:true,loopAnim:true,turn:turnOf(L),face:+L.face||0,fadeIn:hold?Math.min(150,hold):0});
    hitAt(start+tot,land,0,chases(inst[inst.length-1],to,start+hold)); };
  const impT=()=>(L.hitT!=null&&L.hitT!==''&&!isNaN(+L.hitT))?+L.hitT:lenMs(L.p);
  const once=(x,y,start,sc=s,extra={},gp)=>{ inst.push(Object.assign({p:L.p,t:start,end:start+lenMs(L.p),x,y,s:sc,a:al},extra)); if(gp) hitAt(start+impT(),gp); };
  const loop=(x,y,start,dur,extra={})=>inst.push(Object.assign({p:L.p,t:start,end:start+(dur||1500),x,y,s,a:al,loopAnim:true,fade:true},extra));
  const sticks=L.stick!=null&&L.stick!==''?!!+L.stick:!!FOLLOW_DEF[L.d];
  const fol=(q,x,y)=>sticks&&q&&q.home?{fol:{q,dx:x-q.x,dy:y-q.y}}:{};
  const nearT=pt=>S.T.reduce((b,q)=>Math.hypot(q.x-pt.x,q.y-pt.y)<Math.hypot(b.x-pt.x,b.y-pt.y)?q:b,S.T[0]);
  switch(L.d){
  case 'show': { // appears on a unit or place: at a spot on it, in a layout, once / for a time / until the skill ends, staying or following
    const life=L.life||'', loose=ctx.drop&&!L.to, base=life&&!loose?(stickQ(tg)||tg):tg, own=base===S.me, R=+v(L,'r');
    let lx=base.x-S.me.x, ly=base.y-S.me.y; if(Math.hypot(lx,ly)<1){ const m=S.main||{x:S.me.x+1,y:S.me.y}; lx=m.x-S.me.x; ly=m.y-S.me.y; }
    const N=life&&L.arr!=='circle'&&L.arr!=='line'&&L.n==null?1:n, att=L.att==='stay'?'':(L.att||'follow'), lag=att==='lag'?+v(L,'lag'):0, P2=posOff(base,L.pos||'chest',false);
    for(let i=0;i<N;i++){ let ox=P2.x+dx, oy=dy; const j=jit();
      if(L.arr==='circle'){ const a=i/N*Math.PI*2-Math.PI/2; ox+=Math.cos(a)*R; oy+=Math.sin(a)*R*GSQ; }
      else if(L.arr==='line'){ const u=0.09*(i+1); ox+=lx*u; oy+=ly*u; }
      const hx=base.x+ox+j.x, hy=base.y+oy+j.y, sc=s*(1+(+L.grow||0)*i), st=t+TT[i], key=L.pos||'chest';
      let x=hx, y=hy+P2.y, hc=null;
      if(!+L.raw&&key!=='point'&&key!=='sky'){ const sp=unitSpot(base,key), f=fitPiece(L.p,sc,key,hx-P2.x+sp.x,hy+sp.y); x=f.x; y=f.y; hc=f.hc; }
      const ex={follow:own?1:0}; if(P2.g) ex.ground=1; if(hc) ex.hc=hc; if(+L.rise>0) ex.rise=+L.rise;
      const fq=own?S.me:base.home?base:(base.unit&&base.unit.home)?base.unit:loose?null:stickQ(tg); if(att&&fq) ex.fol={q:fq,dx:x-fq.x,dy:y-fq.y,lag};
      const gp=ex.fol?(F=>({get x(){ return F.q.x+hx-x+F.dx; },get y(){ return F.q.y+hy-y+F.dy; }}))(ex.fol):{x:hx,y:hy};  // the hit point moves with a following piece
      ex.gp=gp;
      if(!life) once(x,y,st,sc,ex,gp);
      else { loop(x,y,st,life==='end'?3.6e6:+v(L,'dur'),Object.assign({s:sc},ex)); if(life==='end') inst[inst.length-1].untilEnd=1; hitAt(st+impT(),gp); } }   // a staying piece has its impact moment too (its impact pieces start there)
    break; }
  case 'chop': { // the handle is the turning point: the blade starts flat (chopFrom °) and ends at chopTo ° (90 = straight down) with its tip on the target
    const a=AT[L.p]; if(!a) break; const vb=a.vis||[-a.ax,-a.ay,a.fw/a.s-a.ax,a.fh/a.s-a.ay], wide=(vb[2]-vb[0])>=(vb[3]-vb[1]);
    const g0=a.dax?dirOf(a,0):0, ax0=a.dax?a.dax[g0]:a.ax, ay0=a.dax?a.day[g0]:a.ay, BE=bladeEnds(L.p,g0,ax0,ay0), side=L.handle||((BE?BE.wide:wide)?'left':'bottom'), my=(vb[1]+vb[3])/2, mx=(vb[0]+vb[2])/2, opp={left:'right',right:'left',top:'bottom',bottom:'top'}[side];
    const H=BE?BE[side]:{left:[vb[0],my],right:[vb[2],my],bottom:[mx,vb[3]],top:[mx,vb[1]]}[side], Tp=BE?BE[opp]:{left:[vb[2],my],right:[vb[0],my],bottom:[mx,vb[1]],top:[mx,vb[3]]}[side];
    const cxo=a.fw/a.s/2-ax0, cyo=a.fh/a.s/2-ay0, len=Math.hypot(Tp[0]-H[0],Tp[1]-H[1])*s, th0=Math.atan2(Tp[1]-H[1],Tp[0]-H[0]);
    const swing=+v(L,'chopMs'), hold=+v(L,'chopHold'), from=+v(L,'chopFrom'), to=+v(L,'chopTo');
    for(let i=0;i<n;i++){ const st=t+TT[i], self=Math.hypot(tg.x-S.me.x,tg.y-S.me.y)<2, ref=self?(S.main||{x:S.me.x+1}):tg, fw=(ref.x>=S.me.x)?1:-1;
      const sp=unitSpot(tg,L.pos||'chest'), spot={x:tg.x+sp.x+dx*fw,y:tg.y+sp.y+dy}, toR=(fw>0?to:180-to)*Math.PI/180;
      // "the tip lands on it" (default): the handle is set back by the blade's length; "the handle is on it": the blade swings out from there
      const piv=L.chopAt==='handle'?spot:{x:spot.x-Math.cos(toR)*len,y:spot.y-Math.sin(toR)*len}, aim=L.chopAt==='handle'?{x:piv.x+Math.cos(toR)*len,y:piv.y+Math.sin(toR)*len}:spot;
      inst.push({p:L.p,t:st,end:st+swing+hold,x:piv.x,y:piv.y,s,a:al,loopAnim:true,fade:true,chop:{piv,len,hx:(H[0]-cxo)*s,hy:(H[1]-cyo)*s,cxo:cxo*s,cyo:cyo*s,th0,fw,from,to,swing}});
      hitAt(st+(L.hitT!=null&&L.hitT!==''?+L.hitT:swing),aim); }
    break; }
  case 'summon': { // starts beside the caster (several fan out above and below), facing its target
    if(allyUnitDoc(L)){ for(let i=0;i<n;i++) sched(()=>summonUnit(S,L,i),t+TT[i]); break; }   // a real ally: see summonUnit
    if(!AT[L.p]) break; const U=toU&&(toU.unit||toU), q0=S.T.includes(U)?U:null, fw=(tg.x>=CC.x)?1:-1, mx=+v(L,'sumMax')||8000;
    for(let i=0;i<n;i++){ const st=t+TT[i], side=(i%2?1:-1)*Math.ceil(i/2)*30, x0=CC.x+(34+dx)*fw, y0=CC.y+side+dy;
      inst.push({p:L.p,t:st,end:st+mx+1200,x:x0,y:y0,s,a:al,fadeIn:180,
        beast:{q:q0,st:'run',lt:st,face:Math.atan2((tg.y-y0)*2,tg.x-x0),bites:Math.max(1,+v(L,'bites')||3),gap:Math.max(0,+v(L,'biteGap')||0),spd:+v(L,'bspd')||320,max:mx,n:0}}); }
    break; }
  case 'fly': for(let i=0;i<n;i++){const j=jit(), a0={x:src.x+30,y:src.y-35}, b0=aimAt(tg,j.x,-35+dy+j.y,t+TT[i],src); travel(a0,b0,t+TT[i]); } break;
  case 'home': for(let i=0;i<n;i++){const to0=L.multi?S.T[i%S.T.length]:tg, j=jit(), to=aimAt(to0,j.x,j.y-35,t+TT[i],CC), c=+v(L,'curve'); travel({x:CC.x+20,y:CC.y-40},to,t+TT[i],{curve:{x:0,y:(i%2?1:-1)*(c+30*(i%3))},dur:Math.max(300,Math.hypot(to.x-CC.x,to.y+35-CC.y)/sp*1000*1.3),lift:1});} break;
  case 'fan': { // all leave together from one point, at equal angles across the spread
    const a0={x:src.x,y:src.y-35}, base=Math.atan2(tg.y-35-a0.y,tg.x-a0.x), spr=(+v(L,'spread'))*Math.PI/180, dist=Math.hypot(tg.x-a0.x,tg.y-35-a0.y)||1;
    for(let i=0;i<n;i++){ const a=base+(n>1?spr*(i/(n-1)-0.5):0), ux=Math.cos(a), uy=Math.sin(a);
      // converging: each leaves along its own ray, then bends to the target (the curve's middle point lies on that ray)
      if(L.converge) travel(a0,aimAt(tg,0,-35,t,src),t,{curve:{x:dist*(0.6*ux-0.5*Math.cos(base)),y:dist*(0.6*uy-0.5*Math.sin(base))},dur:dist/sp*1000*1.15});
      else travel({x:a0.x+ux*Math.min(30,dist/2),y:a0.y+uy*Math.min(30,dist/2)},{x:a0.x+ux*dist,y:a0.y+uy*dist},t); }
    break; }
  case 'ring': { const R=L.still?(+L.r||110):Math.max(60,+L.r||300);
    for(let i=0;i<n;i++){const a=i/n*Math.PI*2;
      if(L.still){ const gx=CC.x+Math.cos(a)*R, gy=CC.y+Math.sin(a)*R*0.5; once(gx,gy,t+i*60,s,{},{x:gx,y:gy}); }
      else { // outward: centre -> circle; inward: circle -> centre. A spin turns the ring while it moves, so the paths become spirals.
        const inw=!!+L.inward, inr=Math.max(0,+L.inner||0), R0=inw?R:inr, R1=inw?inr:R, spin=L.spin!=null&&L.spin!==''?+L.spin:0, hold=L.hold!=null?+L.hold:0;
        const dur=Math.max(150,Math.abs(R1-R0)/sp*1000), cx0=CC.x, cy0=CC.y-30, live=CC;
        const P=k=>{ const rad=R0+(R1-R0)*k, an=a+spin*k*dur/1000, c=live===S.me?{x:S.me.x,y:S.me.y-30}:{x:cx0,y:cy0}; return [c.x+Math.cos(an)*rad, c.y+Math.sin(an)*rad*GSQ, an]; };
        const head=k=>{ const k1=Math.min(1,k+0.01), k0=k1-0.01, p1=P(k1), p0=P(Math.max(0,k0)); return Math.atan2(p1[1]-p0[1],p1[0]-p0[0]); };
        const wHead=k=>{ const k1=Math.min(1,k+0.01), k0=Math.max(0,k1-0.01), r1=R0+(R1-R0)*k1, r0=R0+(R1-R0)*k0, a1=a+spin*k1*dur/1000, a0=a+spin*k0*dur/1000; return Math.atan2(Math.sin(a1)*r1-Math.sin(a0)*r0,Math.cos(a1)*r1-Math.cos(a0)*r0); };
        inst.push({p:L.p,t,end:t+hold+dur,s,a:al,move:u=>{const k=Math.max(0,(u*(hold+dur)-hold)/dur), p=P(k); return [p[0],p[1],head(k),wHead(k)];},dir:true,loopAnim:true,fade:true,fadeIn:inw&&hold?Math.min(200,hold):0,turn:L.turn?1:0,face:+L.face||0});
        const e1=P(1); hitAt(t+hold+dur,{x:e1[0],y:e1[1]+30}); }
    } break; }
  case 'sky': { const N=AREA, R=+v(L,'spreadR');
    for(let i=0;i<N;i++){ const rnd=N>1||L.spreadR!=null, ra=Math.random()*Math.PI*2, rd=R*Math.sqrt(Math.random()); const p=rnd?{x:tg.x+Math.cos(ra)*rd,y:tg.y+Math.sin(ra)*rd*0.5}:{x:tg.x,y:tg.y};
      const st=t+TT[i], from={x:p.x-90,y:p.y-330}, to={x:p.x,y:p.y-10}, dur=Math.max(150,345/sp*1000*0.9), rot=(AT[L.p]?.dirs||1)>1&&!AT[L.p]?.dax;
      inst.push({p:L.p,t:st,end:st+dur,s,a:al,move:u=>[from.x+(to.x-from.x)*u*u,from.y+(to.y-from.y)*u*u,Math.atan2(to.y-from.y,to.x-from.x)],dir:rot,loopAnim:true,turn:L.turn?1:0,face:+L.face||0});
      hitAt(st+dur,p);
    } break; }
  case 'orbit': { const dur=+v(L,'dur'), spin=+v(L,'spin'), R=orbitR(L,s), rg=ringOf(CC,L.p,R,spin,t);
    // every piece of the same kind orbiting the same centre belongs to one ring: one clock, evenly spaced, moved together
    for(let i=0;i<n;i++){ const e={p:L.p,t,end:t+dur,s,a:al,dir:!L.keep,centre:!!L.keep,loopAnim:true,follow:onCaster?1:0,ring:rg};
      const sg=spin<0?-1:1; e.move=u=>{ const a=ringAngle(rg,e,e.t+u*(e.end-e.t)); return [CC.x+Math.cos(a)*R, CC.y-35+Math.sin(a)*R*GSQ, Math.atan2(GSQ*Math.cos(a)*sg,-Math.sin(a)*sg), a+sg*Math.PI/2]; };
      e.rid=++ringOf.n; rg.mem.push(e); inst.push(e);
      if(L.then){ e.cont=1; const to=L.then==='spread'?S.T[i%S.T.length]:tg;
        sched(()=>{ const q=e.move(1); travel({x:q[0],y:q[1]},aimAt(to,0,-35,t+dur+i*40,CC),t+dur+i*40,{curve:{x:0,y:(i%2?-1:1)*60}}); },t+dur+i*40); }
    } break; }
  case 'scatter': { const R=L.r!=null?+L.r:160, crawl=!!+L.crawl, lift=crawl?0:(L.from==='target'?35:40), o={x:CC.x,y:CC.y-lift}, hold=L.hold!=null?+L.hold:0;
    const rnd=L.goal==='spots'||(L.goal!=='enemies'&&L.rndSpot), sq=crawl?GSQ:1;   // crawling pieces stay on the ground ellipse
    // "random enemies": each piece picks a living enemy inside the circle (on the ground) and chases it while it moves
    let near=L.goal==='enemies'?S.T.filter(q=>alive(q)&&q!==CC&&Math.hypot(q.x-CC.x,(q.y-CC.y)/GSQ)<=R+30):[];
    if(L.goal==='enemies'&&!near.length&&CC!==S.me&&S.T.includes(CC)&&alive(CC)) near=[CC];  // only the start enemy is in reach
    for(let i=0;i<n;i++){
      if(near.length){ const q=near[Math.floor(Math.random()*near.length)], jx=(Math.random()-.5)*14, jy=(Math.random()-.5)*6;
        const to=()=>({x:q.x+jx,y:q.y-(crawl?0:35)+jy}), d0=Math.hypot(to().x-o.x,to().y-o.y), dur=Math.max(160,d0/sp*1000);
        const fi=inst.length; flight(t+TT[i],hold,dur,u=>{ const p=to(); return [o.x+(p.x-o.x)*u,o.y+(p.y-o.y)*u,Math.atan2(p.y-o.y,p.x-o.x)]; },{get x(){return to().x;},get y(){return to().y+(crawl?0:25);}}); inst[fi].aim=q; if(crawl) inst[fi].ground=1; continue; }
      const ra=rnd?Math.random()*Math.PI*2:i/n*Math.PI*2-Math.PI/2, rd=rnd?R*Math.sqrt(0.15+0.85*Math.random()):R;
      const to={x:o.x+Math.cos(ra)*rd,y:o.y+Math.sin(ra)*rd*sq}, dur=Math.max(120,rd/sp*1000), ang=Math.atan2(to.y-o.y,to.x-o.x);
      const fi=inst.length; flight(t+TT[i],hold,dur,u=>[o.x+(to.x-o.x)*u,o.y+(to.y-o.y)*u,ang],{x:to.x,y:to.y+(crawl?0:25)}); if(crawl) inst[fi].ground=1; }
    break; }
  case 'appear': { const R=L.r!=null?+L.r:180, hold=+v(L,'hold'), c=+v(L,'curve');
    const same=!gap&&!gmax; let P0=null, HA=Math.random()*Math.PI*2;
    for(let i=0;i<n;i++){ const to0=L.multi?S.T[i%S.T.length]:tg, to=aimAt(to0,0,-35,t+TT[i],CC); let p0;
      if(same&&P0) p0={...P0}; else if(L.zone==='caster'||L.zone==='target'){ const q=L.zone==='caster'?{x:CC.x,y:CC.y-40}:to, ra=Math.random()*Math.PI*2, rd=R*Math.sqrt(0.2+0.8*Math.random()); p0={x:q.x+Math.cos(ra)*rd,y:q.y+Math.sin(ra)*rd*0.55}; }
      else { do{ p0={x:60+Math.random()*780,y:50+Math.random()*330}; }while(Math.hypot(p0.x-to.x,p0.y-to.y)<130); }
      p0.x=Math.min(880,Math.max(20,p0.x)); p0.y=Math.min(420,Math.max(20,p0.y)); if(same&&!P0) P0={...p0};
      const dist=Math.hypot(to.x-p0.x,to.y-p0.y), side=(same?Math.sin(HA*7):Math.random()*2-1), ha=Math.atan2(to.y-p0.y,to.x-p0.x)+side*65*Math.PI/180, cp={x:p0.x+Math.cos(ha)*(dist*0.4+c*0.6),y:p0.y+Math.sin(ha)*(dist*0.4+c*0.6)};
      const dur=Math.max(450,(dist+c)/sp*1000*1.25);
      flight(t+TT[i],hold,dur,u=>{const q=1-u, tx=to.x, ty=to.y; return [q*q*p0.x+2*q*u*cp.x+u*u*tx, q*q*p0.y+2*q*u*cp.y+u*u*ty, Math.atan2(2*q*(cp.y-p0.y)+2*u*(ty-cp.y),2*q*(cp.x-p0.x)+2*u*(tx-cp.x))];},{get x(){ return to.x; },get y(){ return to.y+35; }},to); }
    break; }
  case 'overhead': { const hold=+v(L,'hold');
    for(let i=0;i<n;i++){ const to0=L.multi?S.T[i%S.T.length]:tg, to=aimAt(to0,0,-35,t+TT[i],CC), j=jit(), aa=n>1?(-160+140*i/(n-1))*Math.PI/180:-Math.PI/2, RA=(n>1&&(gap||gmax))?Math.min(110,45+12*n):0, p0={x:CC.x+Math.cos(aa)*RA+j.x, y:CC.y-105+dy+Math.sin(aa)*RA*0.8+j.y};
      const dur=Math.max(150,Math.hypot(to.x-p0.x,to.y-p0.y)/sp*1000), ang=Math.atan2(to.y-p0.y,to.x-p0.x);
      flight(t+TT[i],hold,dur,u=>{const e=u*u*(1.6-0.6*u), tx=to.x, ty=to.y; return [p0.x+(tx-p0.x)*e,p0.y+(ty-p0.y)*e,u>0.02?Math.atan2(ty-p0.y,tx-p0.x):ang];},{get x(){ return to.x; },get y(){ return to.y+35; }},to);
      const h0=105-dy; inst[inst.length-1].alt=u=>{ const k=Math.max(0,(u*(hold+dur)-hold)/dur), e=k*k*(1.6-0.6*k); return h0+(35-h0)*e; }; }
    break; }
  case 'pierce': { const R=+v(L,'range');
    for(let i=0;i<n;i++){ const j=jit(), a0={x:src.x+30,y:src.y-35}, aim={x:tg.x+j.x,y:tg.y-35+dy+j.y}, d0=Math.hypot(aim.x-a0.x,aim.y-a0.y)||1, ux=(aim.x-a0.x)/d0, uy=(aim.y-a0.y)/d0;
      const dur=R/sp*1000, st=t+TT[i], ang=Math.atan2(uy,ux);
      inst.push({p:L.p,t:st,end:st+dur,s,a:al,move:u=>[a0.x+ux*R*u,a0.y+uy*R*u,ang],dir:true,loopAnim:true,fade:true,turn:L.turn?1:0,face:+L.face||0});
    } break; }
  case 'wall': { const R=+v(L,'range'), sc=+v(L,'spc'), c0={x:src.x+30,y:src.y-35+dy}, aim={x:tg.x,y:tg.y-35}, d0=Math.hypot(aim.x-c0.x,aim.y-c0.y)||1, ux=(aim.x-c0.x)/d0, uy=(aim.y-c0.y)/d0, px=-uy, py=ux;
    for(let i=0;i<n;i++){ const o=(i-(n-1)/2)*sc, a0={x:c0.x+px*o,y:c0.y+py*o}, ang=Math.atan2(uy,ux);
      if(L.conv){ const dur=d0/sp*1000, to=aim; inst.push({p:L.p,t,end:t+dur,s,a:al,move:u=>[a0.x+(to.x-a0.x)*u,a0.y+(to.y-a0.y)*u,Math.atan2(to.y-a0.y,to.x-a0.x)],dir:true,loopAnim:true,turn:L.turn?1:0,face:+L.face||0}); hitAt(t+dur,{x:tg.x,y:tg.y}); continue; }
      const dur=R/sp*1000;
      inst.push({p:L.p,t,end:t+dur,s,a:al,move:u=>[a0.x+ux*R*u,a0.y+uy*R*u,ang],dir:true,loopAnim:true,fade:true,turn:L.turn?1:0,face:+L.face||0});
    } break; }
  case 'chain': { const c=L.chain!=null?+L.chain:2; if(!ctx.tg) hit1(t,tg); chainFrom(tg,c,t); break; }
  case 'dash': { const ddx=tg.x-70-CC.x, ddy=tg.y-CC.y, dur=Math.max(120,Math.hypot(ddx,ddy)/sp*1000*0.45);
    inst.push({kind:'dash',t,end:t+dur,dx:ddx,dy:ddy});
    inst.push({p:L.p,t,end:t+dur,s,a:al,move:u=>[CC.x+ddx*u+30,CC.y+ddy*u-35,Math.atan2(ddy,ddx+70)],dir:true,loopAnim:true});
    hitAt(t+dur,tg);
    inst.push({kind:'ret',t:t+dur+640,end:t+dur+890,dx:ddx,dy:ddy}); break; }
  }
  if(RET){ // back to the caster (followed as it moves) or to where the piece started, from where its move ended or where it hit
    const W=+v(L,'nextWait')||0, sp2=+v(L,'nextSpd')||sp, touch=R=>R&&(R.x>0||onHits(L).length)?Object.assign({},R,{type:'single',pass:true,on:'',x:Math.max(1,R.x),noDmg:R.noDmg||!(R.x>0)}):null;
    inst.slice(I0).filter(e=>e.p&&!e.beast&&e.jump!==1).forEach(e=>{ const q0=e.move&&!e.jump&&L.d!=='orbit'?e.move(0):null, home={x:q0?q0[0]:src.x,y:q0?q0[1]:src.y-35};
      e.fade=false; let gone=0;
      e.goBack=(p,T)=>{ if(gone) return; gone=1; const from={x:p.x,y:p.y}, to=L.next==='start'&&!['show','chop'].includes(L.d)?home:aimAt(S.me,0,-35,T,from,1), dur=Math.max(120,Math.hypot(to.x-from.x,to.y-from.y)/sp2*1000), tot=W+dur;
        const ne={p:L.p,t:T,a0:e.a0??e.t,end:T+tot,s:e.s,a:e.a,dir:true,loopAnim:true,turn:e.move?e.turn:turnOf(L),face:+L.face||0,L,R:touch(resolveDmg(L,!!ctx.child)),FR:null,snd:null,back:1,
          move:u=>{ const k=Math.max(0,(u*tot-W)/dur); return [from.x+(to.x-from.x)*k,from.y+(to.y-from.y)*k,Math.atan2(to.y-from.y,to.x-from.x)]; }};
        dress(ne,L); for(const k of ['sc','faceW','lay','cid']) if(e[k]!=null) ne[k]=e[k]; inst.push(ne); };
      due(e,sched(()=>{ if(e.gone) return; const end=e.end; let p=piecePos(e,end); if(!e.move&&!e.chop){ p=artC(e,p,!!e.ground); if(e.ground) p={x:p.x,y:p.y-35}; }   // a standing piece leaves from the middle of its picture, at body height
        e.goBack(p,end); },e.end)); }); }
  if(NX){ // the second move: every piece waits nextWait ms where its first move ended, then flies to its target, which it chases
    const W=+v(L,'nextWait')||0, sp2=+v(L,'nextSpd')||sp, cv=L.next==='conv'?0:+v(L,'nextCurve');
    const leg2=(e,i,st)=>{ if(e.gone) return; const q=e.move(1), from={x:q[0],y:q[1]}, gr=!!e.ground, oy=gr?0:-35, liv=S.T.filter(alive);
      const U=L.next==='spread'&&liv.length?liv[i%liv.length]:L.next==='near'&&liv.length?liv.reduce((b,u)=>Math.hypot(u.x-from.x,u.y+oy-from.y)<Math.hypot(b.x-from.x,b.y+oy-from.y)?u:b):tg;
      const to=aimAt(U,0,oy,st,from,1), dur=Math.max(120,Math.hypot(to.x-from.x,to.y-from.y)/sp2*1000), side=(i%2?-1:1)*cv;
      inst.push({leg2:U,a0:e.t,p:L.p,t:st,end:st+dur,s:e.s,a:e.a,dir:e.dir,loopAnim:true,turn:e.turn,face:e.face,ground:e.ground,move:u=>{ const tx=to.x, ty=to.y, ddx=tx-from.x, ddy=ty-from.y, l=Math.hypot(ddx,ddy)||1;
        const cx=from.x+ddx/2-ddy/l*side, cy=from.y+ddy/2+ddx/l*side, r=1-u;   // a bend to one side; it follows the target as it moves
        return [r*r*from.x+2*r*u*cx+u*u*tx, r*r*from.y+2*r*u*cy+u*u*ty, Math.atan2(2*r*(cy-from.y)+2*u*(ty-cy),2*r*(cx-from.x)+2*u*(tx-cx))]; }});
      const ne=chases(inst[inst.length-1],to,st,sp2); if(e.L){ ne.L=e.L; ne.R=e.R0||e.R; ne.FR=e.FR0||e.FR; dress(ne,e.L); } for(const k of ['sc','snd','faceW']) if(e[k]!=null) ne[k]=e[k];
      hitAt(st+dur,{get x(){ return to.x; },get y(){ return to.y-oy; }},1,ne); };
    inst.slice(I0).filter(e=>e.move&&!e.kind&&!e.ring&&!e.chop).forEach((e,i)=>{ const T=Math.max(1,e.end-e.t), m0=e.move; e.cont=1;
      if(W>0){ e.move=u=>m0(Math.min(1,u*(T+W)/T)); e.end+=W; } e.fade=false; if(!+L.nextHit1) e.leg1=1;   /* the first move hits what it touches on the way, not where it stops (impact "at the end": only the second move) */ due(e,sched(()=>leg2(e,i,e.end),e.end)); }); }
}
// what is planned for when a piece ends (its impact pieces, jumps, second move, way back) moves with that end
function due(e,...list){ (e.due||(e.due=[])).push(...list); }
function shiftDue(e,d){ for(const x of e.due||[]){ x.t+=d; for(const k of ['end','a0','hop']) if(x[k]!=null) x[k]+=d; shiftDue(x,d); } }
// The enemy a piece chases fell while the piece was on its way: it turns to the next one from where it is, the way it is heading, at its
// own speed, so it lands later or sooner. One that has not set off yet keeps its path and only gets the time its new distance takes.
function reaim(e,T){ const A=e.aimer; if(!A||e.gone||e.landed||T>=e.land||!A.lost()) return;
  const t0=e.t, D0=e.end-t0, m0=e.move, alt0=e.alt, L0=e.launch, wait=e.end-e.land, off=T>L0, u0=((off?T:L0)-t0)/D0, p=m0(u0), d0=Math.hypot(A.x-p[0],A.y-p[1]), end0=e.end;
  if(!A.next()) return;
  const d1=Math.hypot(A.x-p[0],A.y-p[1]);
  if(!off){ const r0=e.land-L0, r1=Math.max(120,r0+(d1-d0)/e.spd*1000), D1=L0-t0+r1+wait, h=L0-t0, old=u=>{ const ms=u*D1; return Math.min(1,(ms<=h?ms:ms<=h+r1?h+(ms-h)/r1*r0:ms-r1+r0)/D0); };
    e.land=L0+r1; e.move=u=>m0(old(u)); if(alt0) e.alt=u=>alt0(old(u)); }
  else { const c=Math.min(d1*0.45,160), cx=p[0]+Math.cos(p[2])*c, cy=p[1]+Math.sin(p[2])*c, far=[0], N=16;   // far: how long the bend is up to each sixteenth, so the piece keeps one speed along it
    for(let i=1,x0=p[0],y0=p[1];i<=N;i++){ const q=i/N, r=1-q, x=r*r*p[0]+2*r*q*cx+q*q*A.x, y=r*r*p[1]+2*r*q*cy+q*q*A.y; far.push(far[i-1]+Math.hypot(x-x0,y-y0)); x0=x; y0=y; }
    const dur=Math.max(120,far[N]/e.spd*1000), D1=T-t0+dur+wait, k=u=>{ const w=Math.max(0,Math.min(1,(u*D1-(T-t0))/dur)), l=w*far[N]; if(w>=1||!far[N]) return w; let i=1; while(far[i]<l) i++; return (i-1+(l-far[i-1])/(far[i]-far[i-1]||1))/N; };
    e.land=T+dur; e.move=u=>{ const q=k(u), r=1-q, tx=A.x, ty=A.y; return [r*r*p[0]+2*r*q*cx+q*q*tx, r*r*p[1]+2*r*q*cy+q*q*ty, Math.atan2(2*r*(cy-p[1])+2*q*(ty-cy),2*r*(cx-p[0])+2*q*(tx-cx))]; };
    if(alt0){ const a0=alt0(u0); e.alt=u=>a0+(35-a0)*k(u); } }
  e.end=e.land+wait; shiftDue(e,e.end-end0); }
function collect(ls,acc=new Set()){ (ls||[]).forEach(l=>{ if(l&&l.p) acc.add(l.p); if(l&&l.hit) collect(l.hit,acc);}); return acc; }
function play(layers){
  if(typeof PREVIEW_OF==='function') layers=PREVIEW_OF(layers); BEFORE_PLAY(); playLayers=tie(expandCombos(clone(layers||[]))).filter(Boolean); preloadDirs(playLayers); inst=[]; RINGS=new Map(); clearTimeout(waitTimer);
  const ids=[...collect(playLayers)], AW=allyWarm(playLayers), warmAll=AW.extra.length?[...playLayers,...AW.extra]:playLayers;
  Promise.all([...ids.map(id=>{const im=img(id); return Promise.all([im.complete?0:new Promise(r=>{im.addEventListener('load',r,{once:true}); im.addEventListener('error',r,{once:true});}), AT[id]&&AT[id].dax?Promise.race([imgD(id)._p,new Promise(r=>setTimeout(r,1500))]):0]);}),warmPics(warmAll,AW.ims),warmSnds(warmAll)]).then(()=>{ warmTints(warmAll,250);
    poseNow=POSE_OF()||'cast';
    const ak=ATK_OF(), wk=document.getElementById('walkIn'), reach=ak.kind==='melee'?MELEE_REACH:Math.max(MELEE_REACH,+ak.range||400), walk=(!wk||wk.checked);
    STAT.dmg=0; STAT.hits=0; STAT.per={}; STAT.kills=0; STAT.dot=0; STAT.heal=0; STAT.hot=0; STAT.healHits=0; STAT.regen=0; STAT.casts=0; STAT.t0=null; showStat();
    inst=[]; MAIN=pickMain(START); CASTER.x=START.x; CASTER.y=START.y;
    APP={ms:1e9,reach,kind:ak.kind,walk,ap:0}; tStart=performance.now(); playing=true;
    if(walk&&gdist(CASTER,MAIN)>reach) PHASE='approach'; else { if(!walk){ const p=stopPoint(MAIN,reach); CASTER.x=p.x; CASTER.y=p.y; } beginCast(0); }
  });
}
function beginCast(T){
  { const now=performance.now(); applyBuffs(CASTER,'self',now); for(const f of friends()) applyBuffs(f,'team',now); }
  PHASE='cast'; APP.ms=T; faceTo(MAIN); STAT.casts=(STAT.casts||0)+1; if(STAT.t0==null) STAT.t0=T;
  const rw=document.getElementById('relWait'); relMs=(!rw||rw.checked)?releaseAt():0;
  playLayers.forEach(l=>spawn(l,T+relMs,{}));
  sched(()=>{},T+poseLen()); const vo=VOICE_OF(); if(vo) playSnd(vo);
}
// ---------- caster character ----------
const POSES={cast:'Cast (hands)',strike1:'Strike 1',strike2:'Strike 2',none:'None (stand)'}, CMS=65;
let CD_OF=()=>0; // cooldown of the current skill and level, in seconds
let CASTERS={}, curCaster='', relMs=0, poseNow='cast', POSE_OF=()=>'cast', ATK_OF=()=>({kind:'range',range:400}), APP={from:200,to:200,ms:0,reach:400,kind:'range'};
const cimg={}; function casterImg(id){ if(CASTERS[id]&&CASTERS[id].hero) return HLOOK.img(id); if(CASTERS[id]&&CASTERS[id].world) return WORLD.img(id); if(!cimg[id]){ cimg[id]=new Image(); cimg[id].src=ART+'c/'+id+'.webp'; } return cimg[id]; }
// one attack lasts Frame/đòn game frames at 18 frames per second; the caster's pose is played over exactly that time
function atkFrames(){ return COMBAT.attack_frames((+BS.aspd||0)+(playing?buffSum(CASTER,'aspd',performance.now()):0)); }   // a hero attack-speed buff adds its points
function atkMs(){ return atkFrames()*1000/18; }
function poseLen(){ const c=CASTERS[curCaster]; if(!c||poseNow==='none') return 0; return atkMs(); }
function releaseAt(){ const c=CASTERS[curCaster]; if(!c||poseNow==='none') return 0; const n=c.acts[poseNow].n; return Math.round(n*(poseNow==='cast'?0.5:0.55))*atkMs()/n; }
function contOn(){ if(typeof view!=='undefined'&&view==='catalog') return false; const c=document.getElementById('cont'); return !!(c&&c.checked); }
function drawCaster(T,x,y,col,mode,flip){
  const c=CASTERS[curCaster], im=c&&casterImg(c.id); if(!c||!im.complete||!im.naturalWidth){ figure(x,y,col); return; }
  let act='stand', k=Math.floor(T/CMS);
  const PT=T-(APP.ms||0);
  if(mode==='run') act='run'; else if(playing&&poseNow!=='none'&&PT>=0&&PT<poseLen()){ act=poseNow; k=Math.floor(PT*c.acts[poseNow].n/poseLen()); }
  const A=c.acts[act]; k=act===poseNow&&mode!=='run'?Math.min(A.n-1,k):((k%A.n)+A.n)%A.n;
  const dd=A.dirs?pickDir(CFACE,CDIRS):{d:12,m:false}, row=A.dirs?(A.dirs[dd.d]??A.dirs['12']??Object.values(A.dirs)[0]):A.row, mir=dd.m!==!!flip;
  cx.save(); cx.fillStyle='rgba(0,0,0,.45)'; cx.beginPath(); cx.ellipse(x,y+2,26,8,0,0,7); cx.fill();
  cx.translate(x,y); if(mir) cx.scale(-1,1);
  cx.drawImage(im,k*c.fw,row*c.fh,c.fw,c.fh,-c.ax,-c.ay,c.fw,c.fh); cx.restore();
}
// ---------- combat rules (mirrors the Rust crate combat-rs; combat.wasm replaces these when present) ----------
const COMBAT={
  src:'js',
  // level multiplier for T1..T4
  level_mult(lv){ return [1,1.35,1.8,2.4][Math.max(0,Math.min(3,lv|0))]; },
  // damage before resistance: rnd in [0,1) gives the ±10% spread
  raw(atk,power,lvm,inst,share,rnd){ return atk*(power/100)*lvm*inst*(share/100)*(0.9+rnd*0.2); },
  // effective resistance: base minus temporary lowering, clamped to [-100, 75]
  resist(base,lowered){ return Math.min(75,Math.max(-100,base-lowered)); },
  // damage after resistance, rounded, at least 1
  resisted(raw,res){ return Math.max(1,Math.round(raw*(1-res/100))); },
  // poison: ms between ticks for m ticks over secs seconds
  tick_interval(ticks,secs){ return Math.max(0.1,secs)*1000/Math.max(1,ticks|0); },
  // chance roll: rnd in [0,1), chance in %
  roll(chance,rnd){ return rnd*100<chance?1:0; },
  // hit radius of a piece from its largest frame side (display px) and scale
  hit_radius(side,scale){ return Math.max(16,Math.min(70,side*scale*0.3)); },
  // the game's level curve: straight line through (l1,v1) and (l2,v2), extended past the ends
  curve(level,l1,v1,l2,v2){ return l2===l1?v1:v1+(v2-v1)*(level-l1)/(l2-l1); },
  // ground distance on the foreshortened stage (one screen px up = two ground px)
  gdist(dx,dy){ return Math.hypot(dx,dy*2); },
  // attack speed % -> game frames per attack (18 frames per second); attacks per second = 18 / frames
  attack_frames(speed){ const T=[[501,4],[351,5],[261,6],[201,7],[158,8],[126,9],[101,10],[81,11],[64,12],[51,13],[39,14],[29,15],[21,16],[13,17],[6,18],[1,19]]; for(const [a,f] of T) if(speed>=a) return f; return 20; }
};
async function loadCombatWasm(url){
  try{ const r=await fetch(url); if(!r.ok) return false;
    const {instance}=await WebAssembly.instantiate(await r.arrayBuffer(),{}); const X=instance.exports;
    const names=['level_mult','raw','resist','resisted','tick_interval','roll','hit_radius','curve','gdist'];
    if(!names.every(n=>typeof X[n]==='function')) return false;
    const J=Object.assign({},COMBAT), probe=[[J.raw(100,150,1.35,1.2,100,0.5),X.raw(100,150,1.35,1.2,100,0.5)],[J.resisted(123.4,33),X.resisted(123.4,33)],[J.resist(40,60),X.resist(40,60)],[J.tick_interval(6,3.3),X.tick_interval(6,3.3)],[J.curve(10,1,45,20,445),X.curve(10,1,45,20,445)],[J.hit_radius(120,0.7),X.hit_radius(120,0.7)]];
    if(!probe.every(([a,b])=>Math.abs(a-b)<1e-9)) { console.warn('combat.wasm disagrees with the JavaScript rules; keeping JavaScript'); return false; }
    for(const n of names) COMBAT[n]=X[n]; if(typeof X.attack_frames==='function'&&[0,1,5,6,80,81,100,101,500,501,900].every(v=>X.attack_frames(v)===J.attack_frames(v))) COMBAT.attack_frames=X.attack_frames; COMBAT.src='wasm'; return true;
  }catch(e){ return false; } }

// ---------- battlefield: ground, enemies, damage ----------
let ENEMIES={}, CFACE=0;
const eimg={}; function enemyImg(id){ if(!eimg[id]){ eimg[id]=new Image(); eimg[id].src=ART+'e/'+id+'.webp'; } return eimg[id]; }
// octant (0=east, clockwise on screen) -> sheet direction + mirror
const CDIRS=[[12,0],[14,0],[14,0],[14,1],[12,1],[10,1],[10,0],[10,0]], EDIRS=[[4,1],[2,1],[2,0],[2,0],[4,0],[6,0],[6,0],[6,1]];
function pickDir(ang,T){ const o=((Math.round(ang/(Math.PI/4))%8)+8)%8; return {d:T[o][0],m:!!T[o][1]}; }
const gdist=(a,b)=>COMBAT.gdist(a.x-b.x,a.y-b.y);
const gang=(a,b)=>Math.atan2((b.y-a.y)*2,b.x-a.x);
function faceTo(q){ if(q) CFACE=gang(CASTER,q); }
const alive=q=>q.state!=='die'&&q.state!=='gone';
function pickMain(from){ const al=TG.filter(alive), L=al.length?al:TG; return L.length?L.reduce((b,q)=>gdist(q,from)<gdist(b,from)?q:b):{x:640,y:295,i:-1,state:'gone',fx:{rd:{}},res:{}}; }
function stopPoint(q,reach){ const vx=START.x-q.x, vy=(START.y-q.y)*2, l=Math.hypot(vx,vy); if(l<=reach) return {x:START.x,y:START.y}; return {x:q.x+vx/l*reach,y:q.y+vy/l*reach/2}; }
// ---------- maps: the ground and the scenery around the fight ----------
// A map is drawn once into two pictures: GROUND (floor, clearing and everything standing behind the fighters: the tree line
// along the top, trees and rocks at the sides, flowers on the grass) and GFRONT (low grass and bushes along the bottom edge,
// drawn over the fighters). The pictures come from the game's own map art, packed in one sheet (SCEN = where each one is).
let GROUND=null, GFRONT=null, SCEN=null, SCEN_SRC=ART+'m/scenery.webp', SCENIMG=null;
let MAPTHEME=(()=>{ try{ return localStorage.getItem('ws_map')||'glade'; }catch(e){ return 'glade'; } })();
const T_=(h,ks)=>ks.map(k=>h+'_'+k);
const MAPS={
  glade:{name:'Green glade',ground:T_('tile_af705a9',[0,1,2,3,4,5,6,7]),clear:T_('tile_395be9b5',[0,1,2,3,4,5]),clearA:0.85,
    trees:[...T_('tree_4cfc15fe',[0,3,6,9]),...T_('tree_4bf23445',[0,4,8]),...T_('tree_f2519848',[0,5]),...T_('tree_43e58e07',[0,6]),...T_('tree_96d2def1',[0,4,8]),...T_('tree_9323ce34',[0,6])],
    small:[...T_('flower_53ffa26a',[0,3,7]),...T_('flower_b5c5a181',[0,3,8]),...T_('flower_49ad85e',[0,1,7]),...T_('grass_3fa54b44',[0,1,5,9]),...T_('grass_d15ed71',[0,1]),...T_('grass_558851ae',[0,1,2])],
    rocks:T_('rock_b42cd031',[0,3,5,10]),front:[...T_('grass_3fa54b44',[0,1,5,9]),...T_('grass_d15ed71',[0,1])],tint:'rgba(20,40,10,.10)'},
  cherry:{name:'Cherry garden',ground:T_('tile_af705a9',[0,1,2,3,4,5,6,7]),clear:T_('tile_a48f13be',[0,1,2,3,4,5]),clearA:0.92,
    trees:[...T_('tree_e9330f0a',[0,4,8]),...T_('tree_c4ad38f6',[0,6]),...T_('tree_e9330f0a',[0,8]),...T_('tree_4bf23445',[0,4])],
    small:[...T_('flower_2f4f5397',[0,2,4,8]),...T_('flower_49ad85e',[0,1,7]),...T_('flower_7236217f',[0]),...T_('grass_3fa54b44',[0,1,5])],
    rocks:T_('rock_2275a8ac',[0,2]),lamps:T_('lamp_4700c16d',[0]),front:[...T_('flower_2f4f5397',[0,2,4,8]),...T_('grass_3fa54b44',[0,1,5,9])],tint:'rgba(60,20,40,.08)'},
  autumn:{name:'Autumn wood',ground:T_('tile_116893e5',[4,14]),clear:T_('tile_395be9b5',[0,1,2,3,4,5]),clearA:0.8,
    trees:[...T_('tree_8fc1c05a',[0,2,4]),...T_('tree_4ed76dc5',[0,3]),...T_('tree_fad94bfd',[0,2]),...T_('tree_8fc1c05a',[0,4])],
    small:[...T_('grass_d15ed71',[0,1]),...T_('grass_558851ae',[0,1,2]),...T_('flower_53ffa26a',[0,3,7]),...T_('flower_7236217f',[0])],
    rocks:T_('rock_b42cd031',[0,3,5,10,13]),front:[...T_('grass_558851ae',[0,1,2]),...T_('grass_d15ed71',[0,1])],tint:'rgba(60,30,0,.10)'},
  pines:{name:'Pine hills',ground:T_('tile_af705a9',[0,1,2,3,4,5,6,7]),clear:T_('tile_395be9b5',[0,1,2,3,4,5]),clearA:0.55,
    trees:[...T_('tree_96d2def1',[0,4,8]),...T_('tree_9323ce34',[0,6]),...T_('tree_ab18ab2f',[0,2])],
    small:[...T_('grass_3fa54b44',[0,1,5,9]),...T_('grass_d15ed71',[0,1]),...T_('flower_49ad85e',[0,1])],
    rocks:[...T_('rock_b42cd031',[0,3,5,10,13]),...T_('rock_2275a8ac',[0,2])],front:T_('grass_3fa54b44',[0,1,5,9]),tint:'rgba(0,20,30,.12)'},
  beach:{name:'Sand beach',ground:T_('tile_395be9b5',[0,1,2,3,4,5]),clear:null,lineY:70,
    trees:T_('tree_c144b385',[0,4]),small:[...T_('grass_3fa54b44',[0,1,9]),...T_('grass_558851ae',[0,1])],rocks:T_('rock_2275a8ac',[0,2]),front:T_('grass_3fa54b44',[0,1,5,9]),tint:'rgba(40,30,0,.06)'},
  // the ones below use the second scenery picture (battle-art/scenery/scenery2.webp); the same maps are in the arena's stage.js
  snow:{name:'Snow mountain',ground:T_('w_ground_3d0ac5ab',[0,1,2,3]),clear:T_('w_ground_56e3e258',[0,1,2,3]),clearA:0.55,trees:[...T_('w_tree_2ae531c8',[0,2]),...T_('w_tree_66c645f8',[1,2]),...T_('w_tree_e1ccf4b9',[0,1]),...T_('w_tree_2ae531c8',[0,2])],small:[...T_('w_bush_617134d1',[0,1,3]),...T_('w_bush_af152539',[5,7,14])],rocks:[...T_('w_rock_48e35df7',[3,14,15,24])],front:[...T_('w_bush_617134d1',[0,1,3])],tint:'rgba(60,90,140,.16)'},
  willow:{name:'Jiangnan willows',ground:T_('w_ground_ef1ffcf4',[0,1,2,3]),clear:T_('w_ground_af193fa8',[0,1,2,3]),clearA:0.85,trees:[...T_('w_tree_30de3e72',[4,7]),...T_('w_tree_926001f7',[5,6]),...T_('w_tree_efa97047',[3,4]),...T_('w_tree_3ac7385b',[2,5,7])],small:[...T_('w_flower_grass_60bd9b63',[6,7,8,9]),...T_('w_flower_grass_60347bc6',[0,7,10]),...T_('w_flower_grass_68f1db5c',[0,1,2])],rocks:[...T_('w_rock_a00308d5',[3,4,8])],front:[...T_('w_flower_grass_60bd9b63',[6,7,8,9]),...T_('w_flower_grass_568a899d',[0,1,2,3])],tint:'rgba(10,40,20,.08)'},
  maple:{name:'Maple valley',ground:T_('w_ground_2aa668e1',[0,1,2,3]),clear:T_('w_ground_d8896d9c',[0,1,2,3]),clearA:0.8,trees:[...T_('w_tree_72a98edb',[1,2,4]),...T_('w_tree_a47d1bcf',[0,4]),...T_('w_tree_9553d1f0',[2,4]),...T_('w_tree_53181790',[0,4]),...T_('w_tree_a1eb1c8b',[0,2])],small:[...T_('w_flower_grass_568a899d',[0,1,2,3]),...T_('w_flower_grass_60347bc6',[0,7,10]),...T_('w_bush_b6cdf6e2',[0,2,3])],rocks:[...T_('w_rock_f32bb0f0',[3,4,8])],front:[...T_('w_flower_grass_568a899d',[0,1,2,3])],tint:'rgba(70,25,0,.10)'},
  bamboo:{name:'Bamboo forest',ground:T_('w_ground_b3f12435',[0,1,2,3]),clear:T_('w_ground_af193fa8',[0,1,2,3]),clearA:0.75,trees:[...T_('w_tree_0196985e',[7,22,27,29,30]),...T_('w_tree_a6a8b698',[2,6,30])],small:[...T_('w_flower_grass_568a899d',[0,1,2,3]),...T_('w_bush_b07a0d31',[0,1,2]),...T_('w_flower_grass_60bd9b63',[6,7,8,9])],rocks:[...T_('w_rock_a00308d5',[3,4,8])],front:[...T_('w_flower_grass_568a899d',[0,1,2,3]),...T_('w_bush_b07a0d31',[0,1,2])],tint:'rgba(0,40,20,.14)'},
  desert:{name:'Desert',ground:T_('w_ground_6e6c2838',[0,1,2,3]),clear:T_('w_ground_84e1fca4',[0,1,2,3]),clearA:0.45,trees:[...T_('w_tree_a629d38f',[3,6,13,14])],small:[...T_('w_dead_tree_f8c9c6c8',[0,2,3])],rocks:[...T_('w_rock_5882407a',[3,4,8])],front:[...T_('w_dead_tree_f8c9c6c8',[0,2,3])],tint:'rgba(70,40,0,.08)'},
  swamp:{name:'Poison swamp',ground:T_('w_ground_71d101f5',[0,1,2,3]),clear:T_('w_ground_532103c2',[0,1,2,3]),clearA:0.7,trees:[...T_('w_dead_tree_53f4fa22',[0,4,6]),...T_('w_tree_e998ad1a',[2,3]),...T_('w_tree_efdb6fba',[1,3]),...T_('w_dead_tree_a6396a73',[0,3])],small:[...T_('w_tree_54750f95',[3,4,5]),...T_('w_cave_wall_49f5f118',[3,5,7]),...T_('w_flower_grass_60bd9b63',[6,7,8,9])],rocks:[...T_('w_rock_f32bb0f0',[3,4,8])],front:[...T_('w_flower_grass_60bd9b63',[6,7,8,9])],tint:'rgba(30,60,0,.20)'},
  lava:{name:'Lava cave',ground:T_('w_ground_926054ac',[0,1,2,3]),clear:T_('w_ground_11e95ce8',[0,1,2,3]),clearA:1,trees:[...T_('w_rock_ef1cb1e6',[2,13,16])],small:[...T_('w_cave_wall_49f5f118',[3,5,7])],rocks:[...T_('w_rock_5882407a',[3,4,8])],front:[...T_('w_rock_5882407a',[3,4,8])],tint:'rgba(30,0,0,.25)'},
  cave:{name:'Rock cave',ground:T_('w_ground_b8240614',[0,1,2,3]),clear:T_('w_ground_532103c2',[0,1,2,3]),clearA:0.7,trees:[...T_('w_rock_ef1cb1e6',[2,13,16])],small:[...T_('w_cave_wall_49f5f118',[3,5,7]),...T_('w_dead_tree_f8c9c6c8',[0,2,3])],rocks:[...T_('w_rock_f32bb0f0',[3,4,8])],front:[...T_('w_rock_f32bb0f0',[3,4,8])],tint:'rgba(0,0,20,.35)'},
  stone:{name:'Stone courtyard (plain)'}};
function setMap(m){ if(!MAPS[m]) m='glade'; MAPTHEME=m; try{ localStorage.setItem('ws_map',m); }catch(e){} GROUND=null; GFRONT=null; document.querySelectorAll('select[data-map]').forEach(s=>{ s.value=m; }); }
function mapOptions(){ return Object.entries(MAPS).map(([k,v])=>`<option value="${k}"${k===MAPTHEME?' selected':''}>${v.name}</option>`).join(''); }
function scenImg(){ if(!SCENIMG){ SCENIMG=new Image(); SCENIMG._ok=false; SCENIMG.onload=()=>{ SCENIMG._ok=true; GROUND=null; GFRONT=null; }; SCENIMG.src=SCEN_SRC; } return SCENIMG; }
let SCENIMG2=null; function scenImg2(){ if(!SCENIMG2){ const i=SCENIMG2=new Image(); i._ok=false; i.onload=()=>{ i._ok=true; GROUND=null; GFRONT=null; }; i.src='/battle-art/scenery/scenery2.webp?v=1'; } return SCENIMG2; }
function makeGround(){ const M=MAPS[MAPTHEME];
  if(M&&M.ground&&String(M.ground[0]).startsWith('w_')&&(!SCEN||!SCEN[M.ground[0]]||!scenImg2()._ok)){ makeStone(); GFRONT=null; return; }
  if(!M||!M.ground||!SCEN||!scenImg()._ok){ makeStone(); GFRONT=null; return; }
  const W=900, H=440, im=SCENIMG; let sd=11+MAPTHEME.length*97; const rnd=()=>{ sd=(sd*16807)%2147483647; return sd/2147483647; }, pick=a=>a[Math.floor(rnd()*a.length)];
  const mk=()=>{ const c=document.createElement('canvas'); c.width=W; c.height=H; return c; };
  const put=(c,name,x,y,sc=1,flip=false,al=1,dark=0)=>{ const r=SCEN[name]; if(!r) return; c.save(); c.globalAlpha=al; if(dark) c.filter=`brightness(${1-dark}) saturate(.85)`; c.translate(x,y); if(flip) c.scale(-1,1); c.drawImage(r.s2?SCENIMG2:im,r.x,r.y,r.w,r.h,-r.ax*sc,-r.ay*sc,r.w*sc,r.h*sc); c.restore(); };
  const tiles=(c,list)=>{ for(let y=0;y<H;y+=128) for(let x=0;x<W;x+=128){ const r=SCEN[pick(list)]; if(r) c.drawImage(r.s2?SCENIMG2:im,r.x,r.y,r.w,r.h,x,y,128,128); } };
  const g=mk(), c=g.getContext('2d'); tiles(c,M.ground);
  // the clearing where they fight: a second floor, faded out at its edge
  const CX=450, CY=282, RX=395, RY=158, inClear=(x,y)=>((x-CX)/RX)**2+((y-CY)/RY)**2;
  if(M.clear){ const k=mk(), kc=k.getContext('2d'); tiles(kc,M.clear); kc.globalCompositeOperation='destination-in'; kc.save(); kc.translate(CX,CY); kc.scale(1,RY/RX);
    const gr=kc.createRadialGradient(0,0,RX*0.55,0,0,RX); gr.addColorStop(0,'rgba(0,0,0,1)'); gr.addColorStop(0.75,'rgba(0,0,0,.6)'); gr.addColorStop(1,'rgba(0,0,0,0)'); kc.fillStyle=gr; kc.fillRect(-RX,-RX,RX*2,RX*2); kc.restore();
    c.globalAlpha=M.clearA||0.85; c.drawImage(k,0,0); c.globalAlpha=1; }
  if(M.tint){ c.fillStyle=M.tint; c.fillRect(0,0,W,H); }
  // everything standing: collected first, then drawn from the back (top) to the front (bottom)
  const back=[], front=[];
  for(let n=0;n<46;n++){ const x=rnd()*W, y=110+rnd()*(H-110); if(inClear(x,y)<1.05) continue; back.push({n:pick(M.small),x,y,s:0.75+rnd()*0.3,f:rnd()<.5}); }
  for(let n=0;n<14;n++){ const x=rnd()*W, y=140+rnd()*280; if(inClear(x,y)<0.75) continue; back.push({n:pick(M.small),x,y,s:0.6+rnd()*0.25,f:rnd()<.5,a:0.85}); }   // a few in the clearing's edge
  if(M.rocks){ [[30+rnd()*40,160+rnd()*30],[870-rnd()*40,175+rnd()*30],[190+rnd()*90,132+rnd()*8],[640+rnd()*110,130+rnd()*10]].forEach(([x,y])=>back.push({n:pick(M.rocks),x,y,s:0.2+rnd()*0.1,f:rnd()<.5})); }
  // the tree line: a far row (smaller, darker) and a near row; then trees at the left and right edges
  for(let x=-60;x<W+60;x+=70+rnd()*40) back.push({n:pick(M.trees),x,y:58+(M.lineY||0)+rnd()*22,s:0.62+rnd()*0.12,f:rnd()<.5,dark:0.25});
  for(let x=-30;x<W+40;x+=110+rnd()*70) back.push({n:pick(M.trees),x,y:104+(M.lineY||0)*0.5+rnd()*24,s:0.78+rnd()*0.14,f:rnd()<.5});
  for(const [x,y] of [[-25+rnd()*30,215+rnd()*30],[-35+rnd()*20,330+rnd()*40],[W+25-rnd()*30,225+rnd()*30],[W+35-rnd()*20,340+rnd()*40]]) back.push({n:pick(M.trees),x,y,s:0.85+rnd()*0.15,f:rnd()<.5});
  if(M.lamps){ for(const x of [CX-RX*0.62,CX+RX*0.62]) back.push({n:pick(M.lamps),x,y:CY-RY*0.78,s:0.6}); }
  for(let x=-10;x<W+20;x+=34+rnd()*40) front.push({n:pick(M.front),x,y:H+4+rnd()*8,s:0.55+rnd()*0.25,f:rnd()<.5});
  front.push({n:pick(M.trees),x:-62+rnd()*10,y:H+80,s:0.7,f:false},{n:pick(M.trees),x:W+62-rnd()*10,y:H+84,s:0.7,f:true});
  back.sort((a,b)=>a.y-b.y).forEach(o=>put(c,o.n,o.x,o.y,o.s,o.f,o.a??1,o.dark||0));
  // a soft shade at the edges, lighter than the old courtyard's
  const vg=c.createRadialGradient(450,260,180,450,260,600); vg.addColorStop(0,'rgba(0,0,0,0)'); vg.addColorStop(1,'rgba(0,0,0,.45)'); c.fillStyle=vg; c.fillRect(0,0,W,H);
  const f=mk(), fc=f.getContext('2d'); front.sort((a,b)=>a.y-b.y).forEach(o=>put(fc,o.n,o.x,o.y,o.s,o.f));
  GROUND=g; GFRONT=f; }
function makeStone(){
  const g=document.createElement('canvas'); g.width=900; g.height=440; const c=g.getContext('2d'); let sd=7;
  const rnd=()=>{ sd=(sd*16807)%2147483647; return sd/2147483647; };
  const bg=c.createLinearGradient(0,0,0,440); bg.addColorStop(0,'#2a2a22'); bg.addColorStop(1,'#3a3628'); c.fillStyle=bg; c.fillRect(0,0,900,440);
  const TW=84, TH=42;
  for(let r=-2;r<440/TH*2+4;r++) for(let q=-2;q<900/TW+3;q++){
    const x=q*TW+(r%2?TW/2:0), y=r*TH/2, v=rnd();
    c.beginPath(); c.moveTo(x,y-TH/2); c.lineTo(x+TW/2,y); c.lineTo(x,y+TH/2); c.lineTo(x-TW/2,y); c.closePath();
    const L=44+Math.floor(v*14), d=Math.floor(rnd()*6); c.fillStyle=`rgb(${L+8+d},${L+6+d},${L-4})`; c.fill();
    c.strokeStyle='rgba(20,18,12,.55)'; c.lineWidth=1.2; c.stroke();
    if(rnd()<0.18){ c.strokeStyle='rgba(15,14,10,.35)'; c.beginPath(); c.moveTo(x-TW/5,y-2); c.lineTo(x+TW/6*rnd(),y+TH/6); c.stroke(); }
  }
  for(let k=0;k<900;k++){ const x=rnd()*900,y=rnd()*440; c.fillStyle=`rgba(${rnd()<.5?'255,240,200':'0,0,0'},${0.04+rnd()*0.06})`; c.fillRect(x,y,1+rnd()*2,1+rnd()); }
  for(let k=0;k<70;k++){ const edge=rnd()<.5, x=rnd()*900, y=edge?rnd()*60:380+rnd()*60; c.strokeStyle=`rgba(${80+rnd()*40|0},${110+rnd()*50|0},60,.55)`; c.lineWidth=1.3;
    for(let b=0;b<5;b++){ c.beginPath(); c.moveTo(x+b*2,y); c.lineTo(x+b*2+(rnd()-.5)*8,y-6-rnd()*8); c.stroke(); } }
  const vg=c.createRadialGradient(450,250,120,450,250,560); vg.addColorStop(0,'rgba(0,0,0,0)'); vg.addColorStop(1,'rgba(0,0,0,.6)'); c.fillStyle=vg; c.fillRect(0,0,900,440);
  GROUND=g; }
// enemies
function enemyAct(q){ return q.state==='die'||q.state==='gone'?'die':q.state==='hurt'?'hurt':q.state==='run'?'run':q.state==='atk'?'strike1':'stand'; }
function drawPull(u,now){}   // a pull shows only as its tag on the HP bar
function drawEnemy(q,now){
  if(q.state==='gone') return; drawPull(q,now);
  const c=ENEMIES[q.look], im=c&&enemyImg(c.id);
  const fa=q.foe&&q.foe.state!=='die'?gang(q,q.foe):q.state==='run'&&q.goal?gang(q,q.goal):gang(q,CASTER);
  cx.save(); cx.globalAlpha=q.alpha;
  if(!c||!im.complete||!im.naturalWidth){ dummy(q); cx.restore(); return; }
  const act=enemyAct(q), A=c.acts[act]||c.acts.stand, dd=pickDir(fa,EDIRS), row=A.dirs[dd.d]??Object.values(A.dirs)[0];
  let k=Math.floor((now-q.st)/CMS); k=(act==='die'||act==='hurt')?Math.min(A.n-1,k):k%A.n;
  cx.fillStyle='rgba(0,0,0,.4)'; cx.beginPath(); cx.ellipse(q.x,q.y+2,24,8,0,0,7); cx.fill();
  const F=q.fx, stun=F.stun&&now<F.stun; if(stun&&act!=='hurt') k=A.n-1;   // hit: the hurt pictures play from the first (a stun holds the last)
  cx.translate(q.x,q.y); if(dd.m) cx.scale(-1,1); cx.drawImage(im,k*c.fw,row*c.fh,c.fw,c.fh,-c.ax,-c.ay,c.fw,c.fh); cx.restore();
  const tint=F.poison?'rgba(90,220,90,':hasDebuff(q,'move',now)?'rgba(120,190,255,':null;
  if(tint&&q.state!=='die'){ cx.save(); cx.globalCompositeOperation='lighter'; cx.fillStyle=tint+'.16)'; cx.beginPath(); cx.ellipse(q.x,q.y-40,26,44,0,0,7); cx.fill(); cx.restore(); }
  if(stun&&q.state!=='die'&&F.stunKind!=='flinch'){ cx.save(); if(F.stunKind==='paralyze'){ const A=AT.P168; if(A) drawPiece(cx,'P168',Math.floor(now/A.ms),q.x,q.y-44); } /* paralyzed: the gold ring P168 above the head */ else for(let i=0;i<3;i++){ const a=now/220+i*2.09; cx.fillStyle='#f4e36b'; cx.beginPath(); cx.arc(q.x+Math.cos(a)*16,q.y-98+Math.sin(a)*5,3,0,7); cx.fill(); } cx.restore(); }
  if(hasDebuff(q,'frost',now)&&q.state!=='die'){ cx.save(); cx.globalCompositeOperation='lighter'; cx.fillStyle='rgba(170,230,255,.14)'; cx.beginPath(); cx.ellipse(q.x,q.y-40,26,44,0,0,7); cx.fill(); cx.restore(); }
}
function hpBar(q){ if(q.state==='gone'||q.state==='die') return; const w=46,x=q.x-w/2,y=q.y-104;
  cx.save(); cx.globalAlpha=q.alpha; cx.fillStyle='rgba(0,0,0,.6)'; cx.fillRect(x-1,y-1,w+2,7); const f=Math.max(0,q.hp/q.max);
  cx.fillStyle=f>.5?'#5fd38a':f>.25?'#e8b23a':'#ff5a4a'; cx.fillRect(x,y,w*f,5);
  if(q.mpMax){ cx.fillStyle='rgba(0,0,0,.6)'; cx.fillRect(x-1,y+6,w+2,4); cx.fillStyle='#5aa8ff'; cx.fillRect(x,y+7,w*Math.max(0,q.mp/q.mpMax),2); }
  const now=performance.now(), F=q.fx, tags=[F.poison?[F.poison.length>1?'P×'+F.poison.length:'P','#7be07b']:null,pulled(q,now)?['Pu','#c69bff']:null,hasDebuff(q,'move',now)?['S','#7fc8ff']:null,F.stun&&now<F.stun?[F.stunKind==='paralyze'?'Pa':F.stunKind==='flinch'?'Fl':'St','#f4e36b']:null,hasDebuff(q,'frost',now)?['Fr','#aae6ff']:null,hasDebuff(q,'res',now)?['R−','#ff9a6b']:null,...(F.buffs&&F.buffs.some(b=>now<b.until&&b.val>0)?[['▲','#9fe3ff']]:[]),...(F.buffs&&F.buffs.some(b=>now<b.until&&b.val<0)?[['▼','#ffb36b']]:[])].filter(Boolean);
  cx.font='bold 10px system-ui,sans-serif'; cx.textAlign='left'; let tx=x; for(const [t,c] of tags){ cx.fillStyle=c; cx.fillText(t,tx,y-3); tx+=cx.measureText(t).width+4; } cx.restore(); }
const ZONE={x0:420,x1:870,y0:160,y1:415};
// ---------- pull ----------
// A pulled unit drifts towards the centre of the piece that hit it at `str` px/s (ground distance; it stops 6 px short), and its
// own walking is faster towards that centre and slower away from it: speed × (1 + str/100 × cos θ), θ = angle between where it
// walks and where the centre is, at most ±90 %. A new pull replaces the old one (new centre, new time).
let PULL_AT=null, CT=0;
function pulled(q,now){ const P=q.fx&&q.fx.pull; if(!P) return null; if(now>=P.until){ q.fx.pull=null; return null; } return P; }
function pullDrift(q,now,dt){ const P=pulled(q,now); if(!P||!alive(q)) return; const dx=P.x-q.x, dy=(P.y-q.y)*2, l=Math.hypot(dx,dy); if(l<=6) return; const st=Math.min(l-6,P.str*dt); q.x+=dx/l*st; q.y+=dy/l*st/2; }
function moveTo(q,p,spd,dt){ const dx=p.x-q.x, dy=(p.y-q.y)*2, l=Math.hypot(dx,dy); if(l<2) return true;
  { const P=pulled(q,performance.now()); if(P){ const cx_=P.x-q.x, cy_=(P.y-q.y)*2, cl=Math.hypot(cx_,cy_); if(cl>1){ const cos=(dx*cx_+dy*cy_)/(l*cl); spd*=Math.max(0.1,1+Math.min(0.9,P.str/100)*cos); } } } const st=Math.min(l,spd*dt); q.x+=dx/l*st; q.y+=dy/l*st/2; return false; }
function updateEnemies(now,dt){
  for(const q of TG){
    const age=now-q.st;
    if(q.state==='die'){ if(age>1700) q.alpha=Math.max(0,1-(age-1700)/500); if(age>2200){ q.state='gone'; q.st=now; } continue; }
    if(q.state==='gone'){ if(age>900){ q.x=q.home.x; q.y=q.home.y; q.hp=q.max; q.state='stand'; q.st=now; q.alpha=0; q.goal=null; rollRes(q); } continue; }
    if(q.alpha<1) q.alpha=Math.min(1,q.alpha+dt*2.5);
    const F=q.fx; pullDrift(q,now,dt); if(F.kb&&now<F.kb.until){ q.x=Math.min(ZONE.x1+20,Math.max(ZONE.x0-80,q.x+F.kb.vx*dt)); q.y=Math.min(ZONE.y1+10,Math.max(ZONE.y0-10,q.y+F.kb.vy*dt)); }
    if(F.poison){ for(const P of F.poison){ while(P.left>0&&now>=P.next&&alive(q)){ P.left--; P.next+=P.int; dot(q,P,now); } } F.poison=F.poison.filter(P=>P.left>0); if(!F.poison.length) F.poison=null; if(!alive(q)) continue; }
    if(now>=(q.rg||0)){ q.rg=now+500; const m=frostLeft(q,now);
      q.hp=Math.min(q.max,q.hp+q.max*BS.hpRegen/100*m); q.mp=Math.min(q.mpMax||0,(q.mp||0)+(q.mpMax||0)*BS.mpRegen/100*m); }
    if(F.stun&&now<F.stun){ if(q.state==='run'){ q.state='stand'; q.st=now; } continue; }
    if(q.state==='hurt'){ const H=ENEMIES[q.look]&&ENEMIES[q.look].acts.hurt; if(H&&now-q.st<H.n*CMS) continue; q.state='stand'; q.st=now; }   // let the flinch finish
    { const a=enemyFoe(q); if(a){ q.foe=a; if(q.state==='run'){ q.state='stand'; q.st=now; } q.goal=null; if(now>=(q.nextHit||0)){ q.state='atk'; q.st=now; q.nextHit=now+1200/Math.max(0.1,1+buffSum(q,'aspd',now)/100); q.hitAt=now+450; } if(q.hitAt&&now>=q.hitAt){ q.hitAt=0; if(a.state!=='die') foeStrike(q,a,now); } if(q.state==='atk'&&now-q.st>800){ q.state='stand'; q.st=now; } continue; } q.foe=null; }
    const beh=BS.beh; let goal=null;
    if(beh==='wander'){ if(!q.goal&&now>q.wait) q.goal={x:ZONE.x0+Math.random()*(ZONE.x1-ZONE.x0),y:ZONE.y0+Math.random()*(ZONE.y1-ZONE.y0)}; goal=q.goal; }
    else if(beh==='toward'){ goal=gdist(q,CASTER)>75?{x:CASTER.x,y:CASTER.y}:null; if(!goal&&q.state!=='atk'){ q.state='atk'; q.st=now; } }
    else if(beh==='strafe'){ if(!q.goal) q.goal={x:q.home.x,y:q.home.y+(q.i%2?-70:70)}; goal=q.goal; }
    else if(beh==='still'){ goal=(Math.abs(q.x-q.home.x)>2||Math.abs(q.y-q.home.y)>2)?q.home:null; }
    if(goal){ if(q.state!=='run'){ q.state='run'; q.st=now; } q.goal=goal;
      if(moveTo(q,goal,(beh==='toward'?70:48)*slowMult(q,now),dt)){ q.state='stand'; q.st=now;
        if(beh==='wander'){ q.goal=null; q.wait=now+500+Math.random()*1300; }
        else if(beh==='strafe'){ q.goal={x:q.home.x,y:q.home.y+((q.goal.y>q.home.y)?-70:70)}; } } }
    else if(q.state==='run'){ q.state='stand'; q.st=now; }
    if(beh!=='toward'&&q.state==='atk'){ q.state='stand'; q.st=now; }
  }
}
// ---------- allies: two fighters on the caster's side. They walk to the nearest enemy and strike it; enemies next to an ally
// strike back. Allies have 10x the enemies' HP and come back 3 s after they fall. Skills can be aimed at them (From/To: ally).
const AL=[]; const ALLY_HP_X=10, ALLY_REACH=70, ALLY_HOMES=[{dx:-40,dy:-70},{dx:-40,dy:70}];
function alliesOn(){ const c=document.getElementById('allyOn'); return !c||c.checked; }
function initAllies(){ CASTER.baseMax=null; CASTER.max=BS.hp*ALLY_HP_X; CASTER.hp=CASTER.max; CASTER.fx={rd:{}}; CASTER.state=undefined; AL.length=0; const looks=Object.keys(CASTERS).filter(id=>id!==curCaster&&!CASTERS[id].world); const now=performance.now();
  ALLY_HOMES.forEach((o,i)=>{ const h={x:START.x+o.dx,y:START.y+o.dy}; AL.push({ally:1,i,x:h.x,y:h.y,home:h,hp:BS.hp*ALLY_HP_X,max:BS.hp*ALLY_HP_X,look:looks[(i*3+1)%Math.max(1,looks.length)]||curCaster,state:'stand',st:now,alpha:1,next:0,tg:null,res:{},fx:{rd:{}}}); }); }
function allyStrike(a,q,now){ const cm=rollCrit(a,now), d=Math.max(1,Math.round(BS.atk*(0.9+Math.random()*0.2)*(cm||1)*Math.max(0,1+buffSum(a,'dmg',now)/100)*(1-resOf(q,'phys',now)/100)));
  hurt(q,d,now,'#9fd8ff',cm); reflectTo(a,q,d,now); }
function foeStrike(q,a,now){ const cm=rollCrit(q,now); let d=Math.max(1,Math.round(BS.atk*(0.9+Math.random()*0.2)*(cm||1)*Math.max(0,1+buffSum(q,'dmg',now)/100)*(1-Math.max(-100,Math.min(95,buffSum(a,'res',now,'phys')))/100)));
  d=Math.round(shieldSplit(a,d,now)); a.hp-=d; FT.push({x:a.x+(Math.random()-.5)*16,y:a.y-96,t:now,txt:cm?d+'!':String(d),col:cm?'#ffe066':'#ff8a8a',big:cm}); reflectTo(q,a,d,now);
  const fz=document.getElementById('foeFrost'); if(fz&&fz.checked){ giveDebuff(a,{stat:'frost'},1,now); }
  if(a===CASTER){ if(a.hp<1) a.hp=1; return; }   // the hero does not fall in the workshop
  if(a.hp<=0){ a.hp=0; a.state='die'; a.st=now; } }
function updateAllies(now,dt){ friendTicks(CASTER,now); buffTick(CASTER,now); for(const q of TG) buffTick(q,now); for(const a of AL) buffTick(a,now); if(!alliesOn()) return;
  for(const a of AL) if(a.state!=='die') friendTicks(a,now);
  for(const a of AL){ const age=now-a.st;
    if(a.state==='die'){ a.alpha=Math.max(0,1-age/1200); if(age>3000){ a.x=a.home.x; a.y=a.home.y; a.hp=a.max; a.state='stand'; a.st=now; a.alpha=0; a.tg=null; } continue; }
    if(a.alpha<1) a.alpha=Math.min(1,a.alpha+dt*2.5);
    if(!a.tg||!alive(a.tg)) a.tg=TG.filter(alive).reduce((b,q)=>!b||gdist(a,q)<gdist(a,b)?q:b,null);
    const q=a.tg; if(!q){ if(moveTo(a,a.home,90,dt)){ if(a.state!=='stand'){ a.state='stand'; a.st=now; } } else if(a.state!=='run'){ a.state='run'; a.st=now; } continue; }
    a.face=gang(a,q);
    if(gdist(a,q)>ALLY_REACH){ if(a.state!=='run'){ a.state='run'; a.st=now; } moveTo(a,{x:q.x-(q.x>a.x?45:-45),y:q.y},buffSum(a,'root',now)?0:95*Math.max(0.1,1+buffSum(a,'move',now)/100),dt); }
    else { if(a.state!=='atk'&&now>=a.next){ a.state='atk'; a.st=now; a.hitAt=now+380; a.next=now+1100/Math.max(0.1,1+buffSum(a,'aspd',now)/100); }
      if(a.hitAt&&now>=a.hitAt){ a.hitAt=0; if(alive(q)) allyStrike(a,q,now); }
      if(a.state==='atk'&&now-a.st>760){ a.state='stand'; a.st=now; } } } }
// an enemy next to a living ally fights it (stands, faces it, strikes every 1.2 s)
function enemyFoe(q){ let b=null; for(const a of [...(alliesOn()?[...AL,...(CASTER.max?[CASTER]:[])]:[]),...SUMS]) if(a.state!=='die'&&gdist(q,a)<ALLY_REACH+15&&(!b||gdist(q,a)<gdist(q,b))) b=a; return b; }
function drawAlly(a,now){ if(a.beast) return drawBeastUnit(a,now); if(a.npc) return drawNpcUnit(a,now); const c=CASTERS[a.look], im=c&&casterImg(c.id); if(!c||!im.complete||!im.naturalWidth) return; drawPull(a,now);
  const age=now-a.st, act=a.state==='run'?'run':a.state==='atk'?'strike1':(a.state==='hurt'&&c.acts.hurt&&age<480)?'hurt':(a.state==='die'&&c.acts.die)?'die':'stand', A=c.acts[act]||c.acts.stand;
  let k=act==='strike1'?Math.min(A.n-1,Math.floor(age/760*A.n)):act==='hurt'?Math.min(A.n-1,Math.floor(age/480*A.n)):act==='die'?Math.min(A.n-1,Math.floor(age/900*A.n)):Math.floor(now/CMS)%A.n;
  const dd=A.dirs?pickDir(a.face||0,CDIRS):{d:12,m:Math.cos(a.face||0)<0}, row=A.dirs?(A.dirs[dd.d]??A.dirs['12']??Object.values(A.dirs)[0]):A.row;
  cx.save(); cx.globalAlpha=a.alpha; cx.fillStyle='rgba(0,0,0,.4)'; cx.beginPath(); cx.ellipse(a.x,a.y+2,24,7,0,0,7); cx.fill();
  cx.translate(a.x,a.y); if(a.big) cx.scale(a.big,a.big); if(dd.m) cx.scale(-1,1); if(a.state==='die'){ cx.globalAlpha=a.alpha*0.8; }
  if(a.state==='hurt'&&age<420&&act!=='hurt'){ const w=Math.sin(Math.PI*age/420); cx.translate(-5*w,0); cx.rotate(-0.17*w); }   // looks without hurt pictures: a flinch leans them back
  const tc=a.tint?npcFrame(im,k*c.fw,row*c.fh,c.fw,c.fh,a.tint,c.id+'|'+act+'|'+row+'|'+k):null; if(tc) cx.drawImage(tc,-c.ax,-c.ay); else cx.drawImage(im,k*c.fw,row*c.fh,c.fw,c.fh,-c.ax,-c.ay,c.fw,c.fh); cx.restore(); }
const barUp=u=>u.beast&&AT[u.beast]?Math.min(110,AT[u.beast].ay+22):u.npc&&ENEMIES[u.npc]?Math.min(110,(ENEMIES[u.npc].ht||70)+30):CASTERS[u.look]&&CASTERS[u.look].world?Math.min(170,CASTERS[u.look].ht*(u.big||1)+30):110;   // a beast's bar sits just above it
function allyBar(a,label){ if(a.state==='die'||!a.max) return; const now=performance.now(), w=46,x=a.x-w/2,y=a.y-barUp(a); cx.save(); cx.fillStyle='rgba(0,0,0,.6)'; cx.fillRect(x-1,y-1,w+2,6);
  cx.fillStyle='#5fc8ff'; cx.fillRect(x,y,w*Math.max(0,a.hp/a.max),4); cx.font='bold 10px system-ui,sans-serif'; cx.textAlign='center'; cx.fillStyle='#bfe6ff';
  const eff=healEff(a,now), tags=(a.fx&&a.fx.hot?' ✚':'')+(eff!==100?` heal ${eff}%`:'')+buffTag(a,now); cx.fillText((label||'Ally '+(a.i+1))+' '+Math.round(a.hp)+'/'+a.max+tags,a.x,y-3); cx.restore(); }
function slowMult(q,now){ const F=q.fx; let p=0; if(F.poison) for(const P of F.poison) p=Math.max(p,P.slow||0); return buffSum(q,'root',now)?0:(1-Math.min(90,p)/100)*Math.max(0.1,1+buffSum(q,'move',now)/100); }
function resetTargets(){ PH=[]; SUMS.length=0; TG.forEach(q=>{ q.baseMax=null; if(q.fx) q.fx.buffs=null; }); if(typeof initAllies==='function'&&Object.keys(CASTERS).length) initAllies(); const now=performance.now(); TG.forEach(q=>{ q.max=BS.hp; q.baseMax=BS.hp; q.hp=BS.hp; q.x=q.home.x; q.y=q.home.y; q.state='stand'; q.st=now; q.alpha=1; q.goal=null; rollRes(q); }); FT=[]; }
// damage
let DMG_OF=()=>({power:100,lv:0,inst:1,dtype:'phys',fx:{},buffs:[],sid:''});
function rawDmg(L,P){ const share=L.share!=null&&L.share!==''?+L.share:100;
  return COMBAT.raw(BS.atk,P.power,COMBAT.level_mult(P.lv||0),P.inst,share,Math.random()); }
function resOf(q,t,now){ return COMBAT.resist((q.res[t]||0)+buffSum(q,'res',now,t),0); }
// critical hits: chance and damage % of the attacker (base + buffs); the workshop hero and fighters without hero stats use BS
function critOf(u,now){ const c=(u&&u.hs&&u.hs.crit!=null?u.hs.crit:BS.crit)+buffSum(u,'crit',now), d=(u&&u.hs&&u.hs.critd!=null?u.hs.critd:BS.critd)+buffSum(u,'critd',now);
  return {c:Math.max(0,Math.min(100,c)),d:Math.max(100,d)}; }
function rollCrit(u,now){ const C=critOf(u,now); return Math.random()*100<C.c?C.d/100:0; }
// mana shield: part of the damage comes off MP while there is MP; damage return: the attacker takes a % of what it dealt
function shieldSplit(q,d,now){ const m=Math.max(0,Math.min(100,buffSum(q,'mshield',now))); if(!m||!(q.mp>0)) return d; const take=Math.min(q.mp,d*m/100); q.mp-=take;
  if(take>=1) FT.push({x:q.x+12,y:q.y-104,t:now,txt:'−'+Math.round(take)+' MP',col:'#9d8cff'}); return d-take; }
function reflectTo(att,q,d,now){ const r=buffSum(q,'reflect',now); if(!(r>0)||!att||att===q||!alive(att)||!att.max) return; const back=Math.max(1,Math.round(d*r/100)); att.lastBy=q;
  if(att===CASTER){ att.hp=Math.max(1,att.hp-back); } else { att.hp-=back; if(att.hp<=0){ att.hp=0; att.state='die'; att.st=now; att.fx={rd:{}}; } }
  FT.push({x:att.x,y:att.y-96,t:now,txt:'↩'+back,col:'#ff9ad5'}); if(typeof ARENA!=='undefined'&&ARENA.on&&!ARENA.paused) ARENA.events.push({kind:'reflect',from:q,to:att,amt:back}); }
// the colour of the piece that hit: its tint (white for black-and-white pieces), else the sprite's own colour
function isDarkHex(h){ if(typeof h!=='string'||h[0]!=='#'||h.length<7) return false; const r=parseInt(h.slice(1,3),16),g=parseInt(h.slice(3,5),16),b=parseInt(h.slice(5,7),16); return 0.299*r+0.587*g+0.114*b<70; }
function pieceHex(e){ if(!e) return ''; if(e.tint) return e.tint.m==='bw'?'#ffffff':e.tint.c; const c=e.L&&CAT[e.L.p]; return (c&&typeof FAM!=='undefined'&&FAM[c.colour])||''; }
function hurt(q,d,now,col,crit){ d=Math.round(shieldSplit(q,d,now)); q.hp-=d; FT.push({x:q.x+(Math.random()-.5)*16,y:q.y-90,t:now,txt:crit?d+'!':String(d),col,big:crit});
  if(q.hp<=0){ q.hp=0; q.state='die'; q.st=now; q.fx={rd:{}}; STAT.kills++; } }
function dot(q,P,now){ if(P.by) q.lastBy=P.by; const d=COMBAT.resisted(P.per*poisonShare(q),resOf(q,P.res||'poison',now)); STAT.dmg+=d; STAT.dot+=d; if(P.drain) q.mp=Math.max(0,(q.mp||0)-d*P.drain/100); hurt(q,d,now,'#7be07b'); showStat(); }
function deal(q,e,now){ if(!alive(q)) return; PULL_AT=e.beast?{x:e.x,y:e.y}:artC(e,piecePos(e,CT),true); const SS=sideOf(e), P=SS.info, raw=e.R.noDmg?0:COMBAT.raw((SS.atkFor?SS.atkFor(e.R.ptype||P.dtype||'phys'):SS.atk),P.power,COMBAT.level_mult(P.lv||0),P.inst,e.R.share,Math.random())*Math.max(0,1+buffSum(SS.me,'dmg',now)/100);
  applyBuffs(q,'enemy',now,P,e.sc);
  const t=e.R.ptype||P.dtype||'phys', TI=typeInfo(t), tf=TI.fx||{kind:'none'}, src=(P.sid||'')+'|'+e.L.p+'|'+e.L.d+'|'+t, skFx=P.fx||{};
  STAT.hits++; STAT.per[q.i]=(STAT.per[q.i]||0)+1;
  if(e._rrT!==now){ e._rrT=now; const M=SS.me?(SS.me._rr||(SS.me._rr={})):{}; e._rrI=M[e.L.p]=M[e.L.p]==null?0:M[e.L.p]+1; }   // one impact = every target hit at this moment
  const DB=layerDebuffs(e.L,e.R,t,e._rrI), dbKey=(P.sid||'')+'|'+e.L.p+'|db'+((DB.find(b=>b.dk)||{}).dk||'');
  if(raw<=0){ if(DB.length) applyList(q,DB,dbKey,now,true,e.sc,0,dbLv(P)); applyFx(q,skFx,0,now,P,SS.me); pieceFlinch(q,e.R,now,P); showStat(); return; } // Power 0 or share 0: statuses only
  const cm=rollCrit(SS.me,now), d=COMBAT.resisted(raw*(cm||1),resOf(q,TI.res,now)); STAT.dmg+=d; if(cm) STAT.crits=(STAT.crits||0)+1; if(e.sc&&e.sc.tally) e.sc.tally(q,'dmg',d,cm);
  if(SS.me&&SS.me.arena) q.lastBy=SS.me; hurt(q,d,now,pieceHex(e)||TI.hex||(RES.find(r=>r[0]===TI.res)||RES[0])[2],cm); reflectTo(SS.me,q,d,now);
  if(alive(q)){ if(DB.length) applyList(q,DB,dbKey,now,true,e.sc,raw,dbLv(P)); typeFx(q,tf,now,P); applyFx(q,skFx,raw,now,P,SS.me); pieceFlinch(q,e.R,now,P); } showStat(); }
// ---------- healing: the reverse of damage ----------
// Friends are the hero (caster) and the allies. Healing effectiveness starts at 100 %; frost removes its % from it (and from
// natural regeneration). A heal = Attack x Power % x level x instinct x share % (+-10 %), like damage, never cut by resistance.
function friends(){ const a=[]; if(CASTER.max) a.push(CASTER); if(typeof AL!=='undefined'&&alliesOn()) for(const f of AL) if(f.state!=='die') a.push(f); for(const b of SUMS) if(alive(b)) a.push(b); return a; }
function healEff(f,now){ const fr=buffSum(f,'frost',now); return Math.max(fr<0?100-dbCap('frost'):0,100+buffSum(f,'healin',now)+fr); }
function frostLeft(f,now){ return Math.max(0,1+buffSum(f,'frost',now)/100); }
function healAmt(f,amt,now,col){ if(!f.max) return 0; const before=f.hp; f.hp=Math.min(f.max,f.hp+amt*healEff(f,now)/100); const got=f.hp-before;
  STAT.heal=(STAT.heal||0)+got; FT.push({x:f.x+(Math.random()-.5)*14,y:f.y-100,t:now,txt:'+'+Math.round(got),col:col||'#7dff9a'}); return got; }
function healOne(f,e,now){ const FR=e.FR||{share:0}, SS=sideOf(e), P=SS.info, raw=COMBAT.raw((SS.healAtk?SS.healAtk():SS.atk),P.power,COMBAT.level_mult(P.lv||0),P.inst,FR.share,Math.random()), skFx=P.fx||{};
  applyBuffs(f,'friend',now,P,e.sc); applyList(f,FR.buffs,(P.sid||'')+'|'+e.L.p+'|fb',now,false,e.sc); if(!(FR.share>0)){ showStat(); return; }   // no heal: buffs only
  STAT.healHits=(STAT.healHits||0)+1; const got=healAmt(f,raw,now); if(e.sc&&e.sc.tally) e.sc.tally(f,'heal',got);
  const h=skFx.hot; if(h&&h.on&&COMBAT.roll(h.chance==null?100:+h.chance,Math.random())===1){ const m=Math.max(1,+h.ticks||6), iv=COMBAT.tick_interval(m,Math.max(0.1,+h.secs||3.3)), F=f.fx=f.fx||{rd:{}};
    const src=(P.sid||'')+'|'+e.L.p; F.hot=(F.hot||[]).filter(x=>x.src!==src); F.hot.push({per:raw*(+h.pct||30)/100,left:m,int:iv,next:now+iv,src}); } showStat(); }
function friendTicks(f,now){ const F=f.fx; if(!F||!F.hot) return; for(const h of F.hot){ while(h.left>0&&now>=h.next){ h.left--; h.next+=h.int; STAT.hot=(STAT.hot||0)+healAmt(f,h.per,now,'#b6ffc6'); showStat(); } } F.hot=F.hot.filter(h=>h.left>0); if(!F.hot.length) F.hot=null; }
// ---------- buffs and debuffs ----------
// A skill's list W.buffs: each entry gives one stat change to a group of units for some seconds (positive = buff, negative = debuff).
// Who: 'enemy' = enemies hit by its damage pieces, 'friend' = friends reached by its heal / buff pieces, 'self' = the hero when the
// skill is cast, 'team' = the hero and every ally when it is cast. A buff landing again refreshes itself (it does not stack); debuffs have levels, see DEBUFFS.
const BSTATS={move:'Move speed %',aspd:'Attack speed %',dmg:'Damage dealt %',maxhp:'Max HP %',maxmp:'Max MP %',res:'Resistance (points)',regen:'HP regeneration (% of max HP per second)',healin:'Healing received % (scales every heal, heal over time and regeneration it gets)',crit:'Critical chance (points)',critd:'Critical damage (points)',reflect:'Damage return % (attackers take this % of what they deal)',mshield:'Mana shield % (this % of damage taken comes off MP)'};
const BDEFVAL={crit:10,critd:30,reflect:20,mshield:25,frost:50,poison:100,pull:60};
// statuses that can sit in a debuff list (value: frost = % cut; the others only use seconds)
const BSTATUS={flinch:'Flinch (stops for a moment)',paralyze:'Paralyze (stunned)',root:'Root (cannot move, can still cast and attack in reach)',frost:'Frost (healing and regeneration −value %)',poison:'Poison (value % of the hit, dealt over the seconds)',pull:'Pull (drawn to the centre of the piece that hit: value = strength)'};

// the default debuff of each element: given by a piece that hits (one roll for the whole group); chance, strength and length come from DEBUFFS
const DKINDS={
  flinch:{el:'Kim',name:'Flinch',list:[{stat:'flinch',val:1,secs:0.33}]},
  weaken:{el:'Mộc',name:'Weaken',list:[{stat:'dmg',val:-15,secs:5},{stat:'res',type:'all',val:-10,secs:5}]},
  paralyze:{el:'Lôi',name:'Paralyze',list:[{stat:'paralyze',val:1,secs:1}]},
  slow:{el:'Thủy / Phong',name:'Slow',list:[{stat:'move',val:-30,secs:5},{stat:'dmg',val:-15,secs:5}]},
  frost:{el:'Băng',name:'Frost',list:[{stat:'frost',val:50,secs:5},{stat:'aspd',val:-20,secs:5}]},
  burn:{el:'Hỏa',name:'Burning',list:[{stat:'res',type:'fire',val:-20,secs:5}]},
  root:{el:'Thổ',name:'Root',list:[{stat:'root',val:1,secs:2}]}};
// skill level (team game) scales a buff's or debuff's strength (em) and length (dm)
const STATUS_SECS={flinch:0.33,paralyze:1,root:2,pull:2};
function scaleFx(b,I){ if(!I||(!(I.em>0&&I.em!==1)&&!(I.dm>0&&I.dm!==1))||!b) return b; const c=Object.assign({},b);
  if(!BSTATUS[b.stat]||b.stat==='frost'||b.stat==='poison'||b.stat==='pull') c.val=Math.round(+b.val*(I.em||1)*10)/10;
  c.secs=Math.round((+b.secs||STATUS_SECS[b.stat]||(b.stat==='poison'?6:5))*(I.dm||1)*100)/100; return c; }
// Debuff levels: every debuff type has four levels, one per skill level T1–T4 (strength %, seconds, and the chance of the effect of
// a damage type; piece_chance = the chance of a piece's default debuff). The same type and level renews itself, whoever gives it;
// different levels run side by side and add up, at most `cap`. The numbers are crates/battle/data/debuffs.json (a test compares them).
const DEBUFFS={"piece_chance":[4,6,8,11],"stun_max":2.5,"root_max":4,"rest":1.5,"types":{"flinch":{"secs":[0.25,0.33,0.42,0.5],"hit":[8,10,12,15]},"paralyze":{"secs":[0.6,0.8,1,1.4],"hit":[7,9,11,14]},"root":{"secs":[1,1.4,1.8,2.4]},"move":{"val":[20,27,35,45],"secs":[2,2.5,3,4],"hit":[20,27,34,42],"cap":70},"frost":{"val":[30,40,50,60],"secs":[3,4,5,6],"hit":[35,45,55,65],"cap":80},"aspd":{"val":[12,17,23,30],"secs":[3,4,5,6],"cap":55},"dmg":{"val":[10,13,17,22],"secs":[4,5,6,7],"cap":45},"resall":{"val":[6,9,13,18],"secs":[4,5,6,7],"cap":60},"res":{"val":[12,18,25,34],"secs":[4,5,6,7],"cap":60},"poison":{"val":[100,130,165,210],"secs":[4,5,6,7],"cap":8},"healin":{"val":[12,17,23,30],"secs":[3,4,5,6],"cap":80},"crit":{"val":[6,9,13,18],"secs":[4,5,6,7],"cap":40},"critd":{"val":[15,22,30,40],"secs":[4,5,6,7],"cap":80},"maxhp":{"val":[5,7,10,14],"secs":[4,5,6,7],"cap":30},"maxmp":{"val":[10,15,20,28],"secs":[4,5,6,7],"cap":60},"regen":{"val":[0.4,0.6,0.8,1.1],"secs":[3,4,5,6],"cap":2.5},"reflect":{"val":[10,15,20,28],"secs":[4,5,6,7],"cap":60},"mshield":{"val":[10,15,20,28],"secs":[4,5,6,7],"cap":60}}};
function dbKind(stat,type){ return DEBUFFS.types[stat==='slow'?'move':stat==='stun'?'paralyze':stat==='res'&&(!type||type==='all')?'resall':stat]; }
function dbCap(stat){ const k=dbKind(stat); return k&&k.cap||Infinity; }
function dbAt(b,lv){ const k=b&&dbKind(b.stat,b.type); if(!k) return b; lv=Math.max(0,Math.min(3,lv|0)); return Object.assign({},b,{val:k.val?k.val[lv]*(b.stat==='frost'||b.stat==='poison'?1:-1):1,secs:k.secs[lv]}); }
const dbLv=P=>P?(P.dlv??P.lv??0):0;   // the level of a cast's debuffs
function hasDebuff(u,stat,now){ const B=u&&u.fx&&u.fx.buffs; return !!B&&B.some(b=>b.stat===stat&&b.lvd&&now<b.until); }
// all poisons together deal at most the cap (% of max HP per second)
function poisonShare(q){ const L=q.fx.poison||[], r=L.reduce((a,p)=>a+p.per*1000/p.int,0); return r>0?Math.min(1,(q.max||0)*dbCap('poison')/100/r):1; }
// a stun ends with the longest one; stun_max seconds without a break give a rest from stuns (root: the same with root_max)
function holdUntil(F,k,max,running,secs,now){ if(!running){ if(now<(F[k+'Rest']||0)) return 0; F[k+'From']=now; } const end=F[k+'From']+max*1000, until=Math.min(end,now+secs*1000); if(until>=end) F[k+'Rest']=end+DEBUFFS.rest*1000; return until>now?until:0; }
// one debuff of a level on a unit (its chance is already rolled); returns the words shown over it, or '' when it does not take hold
function giveDebuff(u,b,lv,now,raw,by){ if(!u) return ''; const F=u.fx=u.fx||{rd:{}}; b=dbAt(b,lv); const key='T'+lv+'|'+b.stat+'|'+(b.stat==='res'?b.type||'all':'');
  if(b.stat==='poison'){ if(!(raw>0)) return ''; const tk=Math.max(1,Math.round(b.secs)); addPoison(u,{pct:b.val/tk,ticks:tk,secs:b.secs,by},raw,now,key,'poison'); return 'poisoned'; }
  if(b.stat==='flinch'||b.stat==='paralyze'||b.stat==='stun'){ const t=holdUntil(F,'stun',DEBUFFS.stun_max,F.stun&&now<F.stun,b.secs,now); if(!t) return ''; setStun(u,(t-now)/1000,b.stat,now); return b.stat==='flinch'?'flinch':'paralyzed'; }
  let until=now+b.secs*1000, val=b.stat==='frost'?-b.val:b.val; if(b.stat==='root'){ until=holdUntil(F,'root',DEBUFFS.root_max,buffSum(u,'root',now)!==0,b.secs,now); if(!until) return ''; val=-1; }
  F.buffs=(F.buffs||[]).filter(x=>x.key!==key&&now<x.until); F.buffs.push({key,stat:b.stat,type:b.type||'all',val,until,lvd:b.stat!=='root'});
  return b.stat==='root'?'rooted':b.stat==='frost'?'frost −'+b.val+'% heal':val+(b.stat==='res'?' '+(b.type&&b.type!=='all'?b.type+' res':'res'):'% '+BSHORT[b.stat]); }
// a debuff in words: its four levels, or (lv given) one of them
function dbText(b,lv){ const k=dbKind(b.stat,b.type); if(!k) return fxText(b); const l=lv==null?[0,1,2,3]:[lv], j=a=>l.map(i=>a[i]).join('/');
  const w=b.stat==='frost'?'frost −'+j(k.val)+'% healing':b.stat==='poison'?'poison '+j(k.val)+'% of the hit':k.val?'−'+j(k.val)+(b.stat==='res'?' '+(b.type||'all')+' resist':'% '+BSHORT[b.stat]):BSHORT[b.stat]; return w+' for '+j(k.secs)+' s'; }
const pieceChance=lv=>lv==null?DEBUFFS.piece_chance.join('/'):DEBUFFS.piece_chance[lv];
// poison: a hit of poison damage deals its damage at once, then poisons (100 % chance) at the skill's level
const POISON_DEF={stat:'poison',val:100,secs:4,chance:100};
let DB_LV=null; const modelLv=()=>DB_LV??(typeof tier==='number'?tier:0);   // the level a damage estimate is for
let DB_T=null; // damage type used when a layer's own type is not known (set while describing a skill)
function isPoisonT(t){ return !!t&&((typeInfo(t).fx||{}).kind==='poison'); }
// a piece may belong to several elements and sub types (EDITS[p].els, main one first); its default debuff comes from the main one
const EL_KIND={Kim:'flinch','Mộc':'weaken','Thủy':'slow',Phong:'slow','Băng':'frost','Hỏa':'burn','Thổ':'root','Lôi':'paralyze','Độc':'weaken'};
function elKind(e){ if(EL_KIND[e]) return EL_KIND[e]; const S=(typeof CFG!=='undefined'&&CFG&&CFG.subs)||[], x=S.find(s=>s.id===e); return (x&&x.parent&&EL_KIND[x.parent])||'flinch'; }
function pieceElems(p){ const e=EDITS[p]; if(e&&Array.isArray(e.els)&&e.els.length) return e.els; const c=CAT[p]; return c&&c.delem?[c.delem]:[]; }
function pieceDkind(p){ const e=EDITS[p]; if(e&&e.dkind) return e.dkind; if(e&&Array.isArray(e.els)&&e.els.length) return elKind(e.els[0]); const c=CAT[p]; return (c&&c.dkind)||'flinch'; }
function defaultDebuffs(p,kind){ const kk=kind||pieceDkind(p), k=DKINDS[kk]||DKINDS.flinch; return k.list.map(b=>Object.assign({},b,{chance:pieceChance(modelLv()),g:'def-'+kk,dk:kk})); }
// a piece with several elements takes turns: each impact gives the next element's debuff (one type per impact); an explicit choice in the piece dialog wins
function pieceKinds(p){ const e=EDITS[p]; if(e&&e.dkind) return [e.dkind]; const E=pieceElems(p); return E.length>1?E.map(elKind):[pieceDkind(p)]; }
// the debuffs a layer gives: off if turned off; its own list if it has one; otherwise its piece's default (on by default for damaging pieces)
function layerDebuffs(L,R,t,rr){ if(!L||!L.p) return []; const on=L.dbOn==null||L.dbOn===''?null:+L.dbOn; if(on===0) return [];
  const hits=R&&R.x>0&&!R.noDmg, pois=hits&&isPoisonT((R&&R.ptype)||t||DB_T), K=pieceKinds(L.p), kind=K[((rr|0)%K.length+K.length)%K.length];
  let list=on===1&&(L.debuffs||[]).length?L.debuffs:(on===1||hits)?defaultDebuffs(L.p,kind):[];
  if(pois&&!list.some(b=>b&&b.stat==='poison')) list=[POISON_DEF,...list];
  return list; }
const BWHO={enemy:'Enemies it hits',friend:'Friends its heal or buff pieces reach',self:'The hero (when cast)',team:'The hero and all allies (when cast)'};
const BSHORT={move:'speed',aspd:'atk speed',dmg:'damage',maxhp:'max HP',maxmp:'max MP',res:'resist',regen:'regen',healin:'healing',crit:'crit',critd:'crit dmg',reflect:'damage return',mshield:'mana shield'};
Object.assign(BSTATS,BSTATUS); Object.assign(BSHORT,{flinch:'flinch',paralyze:'paralyzed',root:'rooted',frost:'frost',poison:'poison',pull:'pulled'});
function buffSum(u,stat,now,type){ const B=u&&u.fx&&u.fx.buffs; if(!B) return 0; let s=0, down=0; for(const b of B) if(b.stat===stat&&now<b.until&&(stat!=='res'||b.type==='all'||b.type===type)){ if(b.lvd) down+=b.val; else s+=b.val; } return s+(down<0?Math.max(down,-dbCap(stat)):0); }
function syncMax(u,now){ if(!u||!u.max) return; if(u.baseMax==null) u.baseMax=u.max; const nm=Math.max(1,Math.round(u.baseMax*Math.max(0.1,1+buffSum(u,'maxhp',now)/100)));
  if(nm!==u.max){ const r=u.hp/u.max; u.max=nm; u.hp=Math.min(nm,Math.max(1,r*nm)); }
  if(u.mpMax){ if(u.baseMp==null) u.baseMp=u.mpMax; const nmp=Math.max(1,Math.round(u.baseMp*Math.max(0.1,1+buffSum(u,'maxmp',now)/100))); if(nmp!==u.mpMax){ const r=(u.mp||0)/u.mpMax; u.mpMax=nmp; u.mp=r*nmp; } } }
function buffTick(u,now){ if(u&&u.regAcc>=1&&now>=(u.regShow||0)){ u.regShow=now+1000; FT.push({x:u.x+18,y:u.y-100,t:now,txt:'+'+Math.round(u.regAcc)+' regen',col:'#9cf0b0'}); u.regAcc=0; if(!u.arena&&typeof showStat==='function') showStat(); } const F=u&&u.fx; if(!F||!F.buffs) return; F.buffs=F.buffs.filter(b=>now<b.until); syncMax(u,now); if(!F.buffs.length){ F.buffs=null; return; }
  if(now>=(u.bt||0)){ u.bt=now+500; const r=buffSum(u,'regen',now); if(r&&u.max&&u.state!=='die'&&u.state!=='gone'){ const amt=u.max*r/100*0.5;
    if(amt>0){ const before=u.hp; u.hp=Math.min(u.max,u.hp+amt*healEff(u,now)/100); const got=u.hp-before; u.regAcc=(u.regAcc||0)+got; STAT.regen=(STAT.regen||0)+got; if(u.stat) u.stat.regen=(u.stat.regen||0)+got; } else { u.hp+=amt; if(u===CASTER||u.ally) u.hp=Math.max(1,u.hp); else if(u.hp<=0){ u.hp=0; u.state='die'; u.st=now; u.fx={rd:{}}; } } } } }
// foe: the debuffs take the level of the cast (side.info) or `lvl`; buffs stay as written, scaled by the skill level
function applyList(u,list,keyBase,now,foe,side,raw,lvl){ if(!u||!list||!list.length) return; const I=side&&side.info, lv=lvl??dbLv(I); { if(I&&(I.em||I.dm)) list=list.map(b=>scaleFx(b,I)); } u.fx=u.fx||{rd:{}}; const txt=[], rolls={};
  list.forEach((b,i)=>{ if(!b||!b.stat||(!+b.val&&!BSTATUS[b.stat])) return; const ch=foe&&b.g&&b.dk?pieceChance(lv):b.chance==null||b.chance===''?100:+b.chance;
    const ok=b.g?(rolls[b.g]??=COMBAT.roll(ch,Math.random())===1):COMBAT.roll(ch,Math.random())===1; if(!ok) return;   // a group of entries rolls once
    if(foe&&dbKind(b.stat,b.type)){ const t=giveDebuff(u,b,lv,now,raw,side&&side.me); if(!t) return; if(!txt.includes(t)) txt.push(t); if(side&&side.log) side.log(u,'debuff',dbAt(b,lv)); return; }
    if(b.stat==='pull'){ const c=PULL_AT||{x:u.x,y:u.y}; u.fx.pull={x:c.x,y:c.y,str:Math.max(1,Math.min(400,+b.val||60)),until:now+Math.max(0.1,+b.secs||2)*1000}; txt.push('pulled'); if(side&&side.log) side.log(u,'debuff',b); return; }
    const key=keyBase+'#'+i, F=u.fx, was=(F.buffs||[]).some(x=>x.key===key&&now<x.until); F.buffs=(F.buffs||[]).filter(x=>x.key!==key&&now<x.until);
    F.buffs.push({key,stat:b.stat,type:b.type||'all',val:+b.val,until:now+Math.max(0.1,+b.secs||5)*1000});
    if(!was) txt.push(((+b.val>0)?'+':'')+(+b.val)+(b.stat==='res'?' '+(b.type&&b.type!=='all'?b.type+' res':'res'):'% '+BSHORT[b.stat])); if(side&&side.log) side.log(u,foe?'debuff':'buff',b); });
  if(txt.length){ syncMax(u,now); FT.push({x:u.x,y:u.y-118,t:now,txt:txt.join(', '),col:foe?'#ffb36b':'#9fe3ff'}); } }
function applyBuffs(u,who,now,info,side){ const K=info||DMG_OF(), list=(K.buffs||[]).map(b=>scaleFx(b,K)); if(!u||!list.length) return; u.fx=u.fx||{rd:{}}; let txt=[];
  list.forEach((b,i)=>{ if(b.who!==who||!b.stat||!+b.val) return; if(COMBAT.roll(b.chance==null||b.chance===''?100:+b.chance,Math.random())!==1) return;
    if(who==='enemy'&&dbKind(b.stat,b.type)){ const t=giveDebuff(u,b,dbLv(K),now,0,null); if(t) txt.push(t); if(t&&side&&side.log) side.log(u,'debuff',dbAt(b,dbLv(K))); return; }
    const key=(K.sid||'')+'#'+i, F=u.fx, was=(F.buffs||[]).some(x=>x.key===key&&now<x.until); F.buffs=(F.buffs||[]).filter(x=>x.key!==key&&now<x.until);
    F.buffs.push({key,stat:b.stat,type:b.type||'all',val:+b.val,until:now+Math.max(0.1,+b.secs||5)*1000});
    if(!was) txt.push(((+b.val>0)?'+':'')+(+b.val)+(b.stat==='res'?' ':'% ')+BSHORT[b.stat]); if(side&&side.log) side.log(u,who==='enemy'?'debuff':'buff',b); });
  if(txt.length){ syncMax(u,now); FT.push({x:u.x,y:u.y-118,t:now,txt:txt.join(', '),col:txt.some(t=>t[0]==='-')&&(who==='enemy')?'#ffb36b':'#9fe3ff'}); } }
function buffTag(u,now){ const B=u&&u.fx&&u.fx.buffs; if(!B) return ''; let up=0, dn=0; for(const b of B) if(now<b.until){ if(b.val>0) up++; else dn++; } return (up?' ▲'+up:'')+(dn?' ▼'+dn:'')+(pulled(u,now)?' ⟳':''); }
function pieceFlinch(q,R,now,P){ if(R.flinch>0&&COMBAT.roll(R.flinch,Math.random())===1) giveDebuff(q,{stat:'flinch'},dbLv(P),now); }
function setStun(q,secs,kind,now){ const F=q.fx, until=now+secs*1000; if(!(F.stun&&F.stun>until)){ F.stun=until; F.stunKind=kind; } q.state='hurt'; q.st=now; }
function typeFx(q,tf,now,P){ if(!tf||!tf.kind||tf.kind==='none'||tf.kind==='poison') return; const lv=dbLv(P), k=dbKind(tf.kind); if(COMBAT.roll(k&&k.hit?k.hit[lv]:+tf.chance||0,Math.random())!==1) return;
  const t=giveDebuff(q,{stat:tf.kind==='slow'?'move':tf.kind},lv,now); if(t&&tf.kind==='paralyze') FT.push({x:q.x,y:q.y-104,t:now,txt:'paralyzed',col:'#f4e36b'}); }
// the same poison (type and level) is renewed: full length, the stronger of the two, its next tick stays due
function addPoison(q,po,raw,now,src,res){ const F=q.fx, m=Math.max(1,+po.ticks||6), iv=COMBAT.tick_interval(m,Math.max(0.1,+po.secs||3.3)), per=raw*(+po.pct||30)/100;
  F.poison=F.poison||[]; const old=F.poison.find(p=>p.src===src), up=old&&old.per>per; F.poison=F.poison.filter(p=>p!==old);
  F.poison.push({per:up?old.per:per,left:m,int:iv,next:old?Math.min(old.next,now+iv):now+iv,src,res:res||'poison',drain:0,slow:0,by:up?old.by:po.by||null}); }
function pendingHits(now){ if(!PH.length) return; const due=PH.filter(h=>now>=h.at); PH=PH.filter(h=>now<h.at); for(const h of due) deal(h.q,h.e,now,true); }
// a skill's own statuses: the chance is the skill's, strength and length are the level's
function applyFx(q,fx,raw,now,P,me){ const roll=c=>COMBAT.roll(c==null?100:+c,Math.random())===1, F=q.fx, lv=dbLv(P);
  for(const [k,stat] of [['poison','poison'],['slow','move'],['flinch','flinch'],['stun','stun'],['frost','frost']]) if(fx[k]&&fx[k].on&&roll(fx[k].chance)) giveDebuff(q,{stat},lv,now,raw,me);
  if(fx.knock&&fx.knock.on&&roll(fx.knock.chance)){ const a=Math.atan2(q.y-CASTER.y,q.x-CASTER.x), px=+fx.knock.px||60; F.kb={vx:Math.cos(a)*px/0.18,vy:Math.sin(a)*px/0.36,until:now+180}; }
  if(fx.resdown&&fx.resdown.on&&roll(fx.resdown.chance)){ giveDebuff(q,{stat:'res',type:fx.resdown.type||'phys'},lv,now); } }
function hitList(){ const n=TG.filter(q=>STAT.per[q.i]).length; return n+' of '+TG.length+' enemies hit: '+TG.map((q,k)=>STAT.per[q.i]?'#'+(k+1)+' ×'+STAT.per[q.i]:null).filter(Boolean).join(', '); }
function showStat(){ const o=document.getElementById('battleOut'); if(!o) return;
  if(contOn()&&playing&&STAT.casts){ const secs=Math.max(0.001,((performance.now()-tStart)*speed-(STAT.t0||0))/1000);
    o.textContent=`Attacking: ${STAT.casts} attack${STAT.casts>1?'s':''} in ${secs.toFixed(1)} s (${(1000/Math.max(atkMs(),(+CD_OF()||0)*1000)).toFixed(2)} per second${(+CD_OF()||0)*1000>atkMs()?', waiting for the '+CD_OF()+' s cooldown':''}), ${STAT.dmg.toLocaleString()} damage in ${STAT.hits} hit${STAT.hits===1?'':'s'}${STAT.dot?` (${STAT.dot.toLocaleString()} from poison)`:''}, ${Math.round(STAT.dmg/secs).toLocaleString()} damage per second${STAT.kills?`, ${STAT.kills} defeated`:''}.`; return; }
  if(STAT.hits&&STAT.dmg===STAT.dot){ o.textContent=`This cast: ${STAT.hits} hit${STAT.hits>1?'s':''} (${hitList()}), ${STAT.dot.toLocaleString()} poison damage so far${STAT.kills?`, ${STAT.kills} defeated`:''}.`; return; }
  const HL=(STAT.heal?` Healed ${Math.round(STAT.heal).toLocaleString()} HP${STAT.hot?` (${Math.round(STAT.hot).toLocaleString()} over time)`:''}.`:'')+(STAT.regen>=1?` Regeneration buffs restored ${Math.round(STAT.regen).toLocaleString()} HP.`:'');
  if(!STAT.hits&&(STAT.heal||STAT.regen>=1)){ o.textContent='This cast:'+HL; return; }
  o.textContent=STAT.hits?`This cast: ${STAT.dmg.toLocaleString()} damage in ${STAT.hits} hit${STAT.hits>1?'s':''} (${hitList()}), ${Math.round((STAT.dmg-STAT.dot)/STAT.hits)} per hit${STAT.dot?`, ${STAT.dot.toLocaleString()} of it from poison`:''}${STAT.kills?`, ${STAT.kills} defeated`:''}.`+HL:'No hits yet this cast.'; }
// sizes measured from the visible art of each piece (atlas ar, vr = half width and half height, ox, oy = art centre from the anchor, display px at scale 1)
function touchOf(p,s,g){ const a=AT[p]; if(!a) return 30; const D=a.dar&&g!=null, ar=D?a.dar[g]:a.ar, vr=D?a.dvr[g]:a.vr; if(ar!=null) return Math.max(12,Math.min(200,(ar+vr)/2*(s||1))); return COMBAT.hit_radius(Math.max(a.fw,a.fh)/a.s,s||1); }
function areaOf(p,s,rot,g){ const a=AT[p]; if(!a) return 70; const D=a.dar&&g!=null, ar=D?a.dar[g]:a.ar, vr=D?a.dvr[g]:a.vr; if(ar!=null){ const t=(+rot||0)*Math.PI/180, w=Math.abs(Math.cos(t))*ar+Math.abs(Math.sin(t))*vr; return Math.max(15,w*(s||1)); } return 70; }
function hitR(e){ return touchOf(e.p,e.s,e.g_); }
function artC(e,c,g){ if(e.chop) return c; if(e.hc&&!e.move) return {x:c.x+e.hc.x,y:c.y+e.hc.y}; const a=AT[e.p]; if(e.move||!a||a.ox==null) return c; const s=e.s||1, D=a.dox&&e.g_!=null, ox=D?a.dox[e.g_]:a.ox, oy=D?a.doy[e.g_]:a.oy; return {x:c.x+ox*s,y:g?c.y+Math.max(-(a.ar||0)*GSQ,Math.min((a.ar||0)*GSQ,oy))*s:c.y}; }  // on the ground a flat effect's centre is at most half its width behind its foot point; a tall one (a pillar, a vortex) stands on it
function near(q,x,y,r,ground){ const by=ground?q.y:q.y-35; return Math.hypot(q.x-x,(by-y)*(ground?2:1))<=r; }
function piecePos(e,T){ if(e.gone&&e.last) return e.last; if(e.chop) return chopTip(e.chop,T-e.t); let x=e.x,y=e.y; if(e.move){ const r=e.move(Math.min(1,(T-e.t)/Math.max(1,e.end-e.t))); x=r[0]; y=r[1]; } return {x,y}; }
// heals / buffs every friend inside the piece's area: on the first friend it touches (moving), when it appears (staying) or where it
// lands; a moving piece that has no enemy part ends on that friend. Independent of the enemy part (a piece can do both).
function friendPart(e,T,now){ const R=e.FR, g=!!e.ground, p=artC(e,piecePos(e,T),g), ended=T>=e.end||e.gone, r=R.touchR||hitR(e), atEnd=R.on==='end'&&e.move;
  if(e.move&&!e.skipF){ const p0=artC(e,piecePos(e,e.t),g); e.skipF=sideOf(e).mates().filter(f=>near(f,p0.x,p0.y,r,g)); }   // not the friend it starts from
  const fr=sideOf(e).mates().filter(f=>!e.skipF||!e.skipF.includes(f));
  if(e.ftrg==null){ const q=e.move&&!atEnd?fr.find(f=>near(f,p.x,p.y,r,g)):null;
    if(e.move&&!q&&!ended) return; if(e.move&&!q&&R.on==='touch'){ e.fDone=1; return; }
    e.ftrg=T; e.fc=0; if(e.move&&q&&!ended&&!(e.R&&e.R.x>0)){ e.gone=1; e.end=T; e.last=p; if(e.goBack) e.goBack(p,T); } }
  while(e.fc<R.x&&T>=e.ftrg+e.fc*R.every){ const c=artC(e,piecePos(e,T),g), rad=R.areaR!=null?R.areaR:Math.max(areaOf(e.p,e.s,e.rot,e.g_),r);
    let got=fr.filter(f=>near(f,c.x,c.y,rad,g)||(!e.move&&near(f,c.x,c.y,rad,!g)));
    if(R.single){ // one friend: the one it follows or touched first, else the nearest inside the area; kept for its later impacts
      if(!(e.fLock&&got.includes(e.fLock))){ const own=e.fol&&got.includes(e.fol.q)?e.fol.q:null; e.fLock=own||got.reduce((b,f)=>!b||Math.hypot(f.x-c.x,(f.y-c.y)*2)<Math.hypot(b.x-c.x,(b.y-c.y)*2)?f:b,null); }
      got=e.fLock?[e.fLock]:[]; }
    got.forEach(f=>healOne(f,e,now)); e.fc++; }
  if(e.fc>=R.x) e.fDone=1; }
function combat(T,now){ CT=T;
  const allW=TG.filter(alive);
  for(const e of inst){ const R=e.R;
    if(e.beast){ beastStep(e,T,now); continue; }
    if(e.p&&e.FR&&!e.fDone&&T>=e.t) friendPart(e,T,now);
    // a piece with no damage that makes its impact only on touch still needs to find what it touches
    if(e.p&&R&&R.x<=0&&R.on==='touch'&&e.move&&!e.fxDone&&T>=e.t&&onHits(e.L).length){ const g=!!e.ground, p=artC(e,piecePos(e,T),g), r=R.touchR||hitR(e);
      const q=(e.sc?e.sc.T.filter(alive):allW).find(q=>q!==e.skipQ&&(!e.aim||q===e.aim)&&near(q,p.x,p.y,r,g)); if(q){ e.fxDone=1; e.gone=1; e.last=p; e.end=T; if(e.goBack) e.goBack(p,T); spawnFx(e,q,T); } else if(T>=e.end) e.fxDone=1; }
    if(!e.p||!R||R.x<=0||e.dmDone||T<e.t) continue;   // no enemy part
    const all=e.sc?e.sc.T.filter(alive):allW;
    const live=all.filter(q=>q!==e.skipQ); // a piece starting on an enemy does not hit that enemy
    const g=!!e.ground, p=artC(e,piecePos(e,T),g), ended=T>=e.end||e.gone, r=R.touchR||hitR(e), reach=e.move?r:Math.max(r,45);
    if(!e.gone) e.last=p;
    if(R.type==='single'&&!R.pass){ // one enemy: the first it touches takes every impact
      if(!e.lock){ const atEnd=R.on==='end'&&e.move; if(atEnd&&!ended) continue; // "at the end of its move": only whoever is there when it lands
        const q=live.find(q=>(!e.aim||q===e.aim)&&near(q,p.x,p.y,reach,g)); if(!q){ if(ended) e.dmDone=1; continue; }  // a piece sent at one enemy passes the others; the last frame (where it lands) still counts
        e.lock=q; e.trg=T; e.c=0; if(e.move&&!atEnd){ e.gone=1; e.end=T; if(e.goBack) e.goBack(p,T); spawnFx(e,q,T); } }
      while(e.c<R.x&&T>=e.trg+e.c*R.every){ deal(e.lock,e,now); e.c++; }
      if(e.c>=R.x||!alive(e.lock)) e.dmDone=1; }
    else if(R.type==='single'){ // pass through: every enemy it touches takes every impact, timed from its own first touch
      e.per=e.per||{}; const atEnd=R.on==='end'&&e.move;
      const lastF=ended&&!e.fin; if(ended) e.fin=1;   // the landing frame still counts once
      if(!atEnd&&(!ended||lastF)) for(const q of live) if(!e.per[q.i]&&near(q,p.x,p.y,reach,g)){ e.per[q.i]={q,t:T,c:0}; if(e.move) spawnFx(e,q,T); }
      if(ended&&atEnd&&!e.endHit){ e.endHit=1; for(const q of live) if(!e.per[q.i]&&near(q,p.x,p.y,reach,g)) e.per[q.i]={q,t:T,c:0}; }
      let busy=!ended; for(const k in e.per){ const h=e.per[k]; while(h.c<R.x&&T>=h.t+h.c*R.every&&alive(h.q)){ deal(h.q,e,now); h.c++; } if(h.c<R.x&&alive(h.q)) busy=true; }
      if(!busy) e.dmDone=1; }
    else { // aoe: bursts on first touch (moving), when it appears (staying) or where it lands; each impact hits everyone inside the radius at that moment
      if(e.trg==null){ const atEnd=R.on==='end'&&e.move, q=e.move&&!atEnd?live.find(q=>near(q,p.x,p.y,r,g)):null;
        if(atEnd&&!ended) continue;
        if(e.move&&!atEnd&&!q&&!ended) continue;
        if(e.move&&!q&&R.on==='touch'){ e.dmDone=1; continue; } /* missed: nothing happens */ e.trg=T; e.c=0; if(e.move&&q&&!ended){ e.gone=1; e.end=T; if(e.goBack) e.goBack(p,T); spawnFx(e,q,T); } }
      while(e.c<R.x&&T>=e.trg+e.c*R.every){ const c=artC(e,piecePos(e,T),g), rad=R.areaR!=null?R.areaR:Math.max(areaOf(e.p,e.s,e.rot,e.g_),r); live.filter(q=>alive(q)&&(g?near(q,c.x,c.y,rad,true):e.move?near(q,c.x,c.y,rad,false):(near(q,c.x,c.y,rad,false)||near(q,c.x,c.y,rad,true)))).forEach(q=>deal(q,e,now)); e.c++; }
      if(e.c>=R.x) e.dmDone=1; }
  } }
HOMES.forEach((h,k)=>{ const q=addEnemy(h,ELOOKS[k]); q.alpha=1; }); MAIN=TG[0];
// ---------- summoned beasts as allies ----------
// A Beast skill (type 'beast', IDs S001…) describes an ally: its look (a beast piece), its stats as % of the summoner's, how many one
// hero may have (the oldest goes when a new one comes), and its own skill (its T1-T4 layers). A summon layer with "Becomes an ally"
// makes such a unit on the summoner's team. It stays until killed. In the arena and the team game it is one more unit for the arena
// AI (chase, cast its skill when ready, otherwise bite); in the workshop updateSums drives it against the training targets.
let SUMS=[];
const BEAST_DEF={p:'B01',hp:60,atk:50,def:50,move:110,aspd:100,max:2,reach:0,skill:'',skills:null,bite:null,basic:'melee'};   // bite: {id, fx} its signature move (a skill or combo, cast with effect fx); basic: 'melee' (built-in strike) or a combo ID   // skills: up to 4 slots {id, t}: id '@own' = its own pieces, else a skill or combo ID; t = level index (0 = T1), -1 = the summoner's level   // skill: '' = its own T1-T4 pieces, else a skill or combo ID it uses
// what an ally looks like: a beast piece (B01…), a training NPC (E01…) or a hero (C01…)
function unitKind(look){ return AT[look]&&AT[look].bd?'beast':(typeof ENEMIES!=='undefined'&&ENEMIES[look])?'npc':(typeof CASTERS!=='undefined'&&CASTERS[look])?'hero':''; }
const UNIT_MIN_CD=3;   // seconds: an ally waits at least this long between casts of one skill, so its normal attack gets used
function unitCastGap(u){ return Math.max(1200,2*1000/Math.max(0.2,u.hs.aspd||1)); }   // ms after a cast before the next: room for two normal attacks
function summonerSkill(S){ const id=S&&S.info&&S.info.sid?String(S.info.sid).split('@')[0]:''; return (id&&typeof SKILLS!=='undefined'&&SKILLS[id])||(typeof W!=='undefined'?W:null); }
function unitSlots(B){ if(Array.isArray(B.skills)){ const a=B.skills.slice(0,4).map(s=>s&&s.id?{id:String(s.id),t:s.t==null?-1:+s.t}:null); while(a.length<4) a.push(null); return a; }
  if(B.skill) return [{id:B.skill,t:-1},null,null,null]; return [0,1,2,3].map(()=>({id:'@owner',t:-2})); }
// the owner's skills an ally may borrow (slot i = the i-th): in the arena the hero's own skills; in the workshop the skills of the
// summoning skill's school (else of its element), first 4 by ID. Skills that summon allies are left out, so allies never chain summons.
function summonsAllies(K){ let f=false; const w=a=>(a||[]).forEach(L=>{ if(!L||f) return; if(L.d==='summon'&&(L.ally||L.beastId)) f=true; w(L.hit); w(L.kids); w(L.then); }); (K&&K.tiers||[]).forEach(w); return f; }
function ownerSkills(own,SK){ if(own&&Array.isArray(own.skills)&&own.skills.length&&!own.summon) return own.skills.map(s=>s&&s.K).filter(K=>K&&K.type!=='beast'&&!summonsAllies(K));
  const all=Object.values(typeof SKILLS!=='undefined'?SKILLS:{}).filter(K=>K&&K!==SK&&K.type!=='beast'&&K.type!=='combo'&&!summonsAllies(K)&&(K.tiers||[]).some(t=>t&&t.length)).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const sch=SK&&SK.school, el=SK&&[...(SK.elements||[]),...(SK.subs||[])];
  let L=sch?all.filter(K=>K.school===sch):[]; if(!L.length&&el&&el.length) L=all.filter(K=>[...(K.elements||[]),...(K.subs||[])].some(e=>el.includes(e))); if(!L.length) L=all; return L.slice(0,4); }
// a bite's effect: the debuff list put on every piece of the bite
const BITE_FX={poison:{name:'Poison',list:[{stat:'poison',val:100,secs:6,chance:100}]},frost:{name:'Frost',list:[{stat:'frost',val:50,secs:5,chance:100},{stat:'aspd',val:-20,secs:5,chance:100}]},
  slow:{name:'Slow',list:[{stat:'move',val:-30,secs:4,chance:100}]},root:{name:'Root',list:[{stat:'root',val:1,secs:1.5,chance:100}]},paralyze:{name:'Paralyze',list:[{stat:'paralyze',val:1,secs:1,chance:100}]},
  flinch:{name:'Flinch',list:[{stat:'flinch',val:1,secs:0.33,chance:100}]},burn:{name:'Burn',list:[{stat:'res',type:'fire',val:-20,secs:5,chance:100},{stat:'poison',val:40,secs:4,chance:100}]},
  weaken:{name:'Weaken',list:[{stat:'dmg',val:-15,secs:5,chance:100},{stat:'res',type:'all',val:-10,secs:5,chance:100}]}};
const BITE_CD=6, BASIC_RANGE=200, BITE_RANGE=240, BITE_C={};
function biteDoc(B){ const b=B&&B.bite; if(!b||!b.id) return null; const src=typeof SKILLS!=='undefined'?SKILLS[b.id]:null; if(!src) return null; const key=b.id+'|'+(b.fx||'')+'|'+(src.at||0); if(BITE_C[key]) return BITE_C[key];
  const K=clone(src), fx=BITE_FX[b.fx]; if(fx){ const set=a=>(a||[]).forEach(L=>{ if(!L||typeof L!=='object') return; L.dbOn=1; L.debuffs=clone(fx.list); set(L.hit); set(L.kids); set(L.then); }); (K.tiers||[]).forEach(set); }
  const far=(K.tiers||[]).some(t=>(t||[]).some(L=>L&&(L.d==='fly'||L.to==='nearE'))); if(far&&!(+K.range>0)) K.range=BITE_RANGE; if(!far) K.atk='melee';
  K.name=(src.name||'Bite')+(fx?' · '+fx.name:''); return BITE_C[key]=K; }
// the skills a summoned ally casts. ctx.over: the summoning piece's own slots (they win over the ally's); ctx.owner: the owner's skills.
// Level: a slot's own T1-T4, or -1 = the summoner's level, or -2 = the owner rule (T1 when summoned by T1/T2, T2 when by T3/T4).
function unitSkills(K,B,lv,now,ctx){ ctx=ctx||{}; const out=[], sl=unitSlots(B), ov=ctx.over||[], own=ctx.owner||[], ruleT=lv>=2?1:0;
  const bK=biteDoc(B); if(bK){ const tier=bK.type==='combo'?0:beastLevel(bK,0); if(tier>=0) out.push({K:bK,tier,lvl:lv,ready:now+500,mp:0,bite:1,cd:+(B.bite.cd)||BITE_CD}); }
  for(let i=0;i<4;i++){ let x=sl[i]; const o=ov[i]; if(o) x=o==='-'?null:{id:o,t:ctx.overLv!=null&&ctx.overLv!==''?+ctx.overLv:-2}; if(!x) continue;
    const SK=x.id==='@owner'?(own[i]||null):x.id==='@own'?K:(typeof SKILLS!=='undefined'&&SKILLS[x.id]&&SKILLS[x.id].type!=='beast'?SKILLS[x.id]:null); if(!SK) continue;
    const t=x.t===-2||(x.id==='@owner'&&x.t==null)?ruleT:x.t>=0?x.t:lv;
    const tier=SK.type==='combo'?(SK.tiers&&SK.tiers[0]&&SK.tiers[0].length?0:-1):beastLevel(SK,t); if(tier<0) continue;
    out.push({K:SK,tier,lvl:t,ready:now+600+out.length*500,mp:mpCost(SK,tier),slot:i}); }
  return out; }
// an ally's colour: its own (the Beast box), else the one its summoning piece had from the Colour section it used to show
const TINTK=['tint','tintM','tintS','tintW','tintT'];
function allyTintSrc(L,B){ return tintOf(B)?B:L||{}; }
// a normal hit (claw strike or basic combo) gives the target its debuffs and the beast its buffs
function unitHitFx(u,q,now,raw){ const N=u&&u.nfx; if(!N) return; if(q&&alive(q)&&(N.debuffs||[]).length) applyList(q,N.debuffs,'nfx|'+u.id,now,true,null,raw||0,u.dlv||0); if((N.buffs||[]).length) applyList(u,N.buffs,'nfxb|'+u.id,now,false,null,0); }
function withHitFx(layers,u){ const N=u&&u.nfx; if(!N||!(N.debuffs||[]).length) return layers; const set=a=>(a||[]).forEach(L=>{ if(!L||typeof L!=='object') return; L.dbOn=1; L.debuffs=clone(N.debuffs); set(L.hit); set(L.kids); set(L.then); }); set(layers); return layers; }
const NPCT=new Map();
function npcFrame(im,sx,sy,sw,sh,t,key){ const k=key+'|'+t.c+'|'+t.s+'|'+t.m; let c=NPCT.get(k); if(c) return c; c=document.createElement('canvas'); c.width=sw; c.height=sh; const g=c.getContext('2d');
  g.drawImage(im,sx,sy,sw,sh,0,0,sw,sh);
  if(t.m==='bw'){ g.globalCompositeOperation='saturation'; g.fillStyle='#808080'; g.fillRect(0,0,sw,sh); } else { g.globalCompositeOperation='color'; g.globalAlpha=Math.min(1,(+t.s||70)/100); g.fillStyle=t.c; g.fillRect(0,0,sw,sh); g.globalAlpha=1; }
  g.globalCompositeOperation='destination-in'; g.drawImage(im,sx,sy,sw,sh,0,0,sw,sh); if(NPCT.size>800) NPCT.clear(); NPCT.set(k,c); return c; }
function unitBasic(B){ const id=B&&B.basic; if(!id||id==='melee') return null; const K=typeof SKILLS!=='undefined'?SKILLS[id]:null; return K?{K,tier:0,basic:1}:null; }
// the skills a summoned ally casts: one per filled slot, at the slot's level (or the summoner's)
function unitSkillDoc(K,B){ if(B&&B.skill){ const k=typeof SKILLS!=='undefined'?SKILLS[B.skill]:null; if(k&&k.type!=='beast') return k; } return K; }
// presets (config/allies): starting points for + Add beast; a beast piece carries its own copy in L.ally
let ALLY_PRESETS={}, ALLY_DOC={}, PACK_ALLIES=[];
// The game pack's presets (pack-allies.json) join the saved list until that list has been saved once with them (pack:1), so a preset
// deleted later stays deleted. Saved presets win: a look that already has one is skipped, and a taken ID moves to the next free one.
function mergePresets(){ const L=Object.assign({},ALLY_DOC.list); if(!ALLY_DOC.pack){ const have=new Set(Object.values(L).map(a=>a&&a.p)); let n=Math.max(0,...Object.keys(L).concat(PACK_ALLIES.map(a=>a.id)).map(k=>+((/^A(\d+)$/.exec(k)||[])[1]||0)));
    for(const a of PACK_ALLIES){ if(have.has(a.p)) continue; const id=L[a.id]?'A'+(++n):a.id; L[id]=Object.assign(clone(a),{id}); } }
  ALLY_PRESETS=L; }
function asUnitDoc(src,key){ if(!src) return null; if(src.beast) return src; return {id:key||src.id||('ally:'+(src.name||src.p)),name:src.name||'Beast',desc:src.desc||'',type:'beast',tiers:[[],[],[],[]],beast:src,el:src.el||''}; }
function allyUnitDoc(L){ if(!L) return null; if(L.ally) return asUnitDoc(L.ally,'ally:'+(L.ally.from||L.ally.name||L.ally.p)); if(L.beastId){ const k=beastDoc(L.beastId); return k?asUnitDoc(k,L.beastId):null; } return null; }
function blankAlly(){ return {name:'New beast',desc:'',el:'',p:'B01',hp:60,atk:50,def:50,move:110,aspd:100,max:2,reach:0,bite:{id:'C011',fx:''},basic:'melee',skills:[0,1,2,3].map(()=>({id:'@owner',t:-2}))}; }
function allyFromPreset(id){ if(id==='new') return blankAlly(); const P=ALLY_PRESETS[id]; if(!P) return null; const a=clone(P); delete a.id; a.from=id; return a; }
function beastDoc(id){ if(ALLY_PRESETS[id]) return ALLY_PRESETS[id]; if(typeof W!=='undefined'&&W&&W.id===id&&W.type==='beast') return W; const k=typeof SKILLS!=='undefined'?SKILLS[id]:null; return k&&k.type==='beast'?k:null; }
function beastCfg(K){ return Object.assign({},BEAST_DEF,K&&K.beast?K.beast:(K&&K.p&&!K.tiers?K:{})); }
function beastLevel(K,lv){ const has=t=>Array.isArray((K.tiers||[])[t])&&K.tiers[t].length; for(let t=Math.min(3,Math.max(0,lv|0));t>=0;t--) if(has(t)) return t; return -1; }
function wsBase(own){ return {hp:own&&own.max?own.max:BS.hp*ALLY_HP_X,mp:BS.mp,patk:BS.atk,matk:BS.atk,pres:0,mres:0,range:80,move:90,aspd:Math.max(0.2,(+BS.aspd||81)/100),crit:BS.crit,critd:BS.critd,hpr:0,mpr:BS.mpRegen||0}; }
function wsSide(u){ const S=Object.create(DEFSIDE); Object.defineProperties(S,{me:{value:u},main:{value:null,writable:true},info:{value:null,writable:true},atk:{get(){ return u.hs.patk; }}}); S.atkFor=t=>t==='phys'?u.hs.patk:u.hs.matk; S.healAtk=()=>u.hs.matk; return S; }
function summonUnit(S,L,i){ const K=allyUnitDoc(L), own=S&&S.me; if(!K||!own) return null; const now=performance.now(), B=beastCfg(K), kind0=unitKind(B.p), look=kind0?B.p:(AT[L.p]&&AT[L.p].bd?L.p:'B01'), kind=kind0||'beast', str=Math.max(0.1,(+L.uStr||100)/100);
  const AR=typeof ARENA!=='undefined'&&ARENA.on&&own.arena?ARENA:null, list=AR?AR.units:SUMS;
  // the cap: one hero keeps at most B.max of this beast; the oldest goes
  const mine=list.filter(u=>u.summon&&u.owner===own&&u.K&&u.K.id===K.id&&alive(u)).sort((a,b)=>a.born-b.born);
  while(mine.length>=Math.max(1,+B.max||1)){ const o=mine.shift(); o.hp=0; o.state='die'; o.st=now; }
  const basic=unitBasic(B), base=own.hs||wsBase(own), reach=+B.reach>0?+B.reach:basic?BASIC_RANGE:kind==='beast'?beastReach({p:look,s:1}):60, pc=(v,k)=>v*(+B[k]||0)/100*(k==='hp'||k==='atk'?str:1);
  const hs=Object.assign({},base,{hp:Math.max(1,pc(base.hp,'hp')),patk:pc(base.patk,'atk'),matk:pc(base.matk,'atk'),pres:Math.min(75,pc(base.pres,'def')),mres:Math.min(75,pc(base.mres,'def')),move:pc(base.move,'move'),aspd:Math.max(0.2,pc(base.aspd,'aspd')),range:reach,hpr:pc(base.hpr||0,'hp'),mp:base.mp||0,mpr:base.mpr||0});
  const tg=S.main&&alive(S.main)?S.main:null, fw=tg?(tg.x>=own.x?1:-1):(own.team==='B'?-1:1), side=(i%2?1:-1)*Math.ceil(i/2)*34, x=own.x+46*fw, y=own.y+side+(i?0:8);
  const u={summon:1,beast:kind==='beast'?look:null,npc:kind==='npc'?look:null,look:kind==='hero'?look:null,owner:own,K,team:own.team||'A',arena:AR?1:0,id:(own.id||'Hero')+'·'+K.id,name:K.name||'Beast',race:own.race||'nhan',lv:own.lv||1,pt:own.pt||{str:0,int:0,agi:0},hs,
    hp:hs.hp,max:Math.round(hs.hp),baseMax:Math.round(hs.hp),mp:hs.mp,mpMax:Math.round(hs.mp)||1,baseMp:Math.round(hs.mp),tint:tintOf(allyTintSrc(L,B)),nfx:B.nfx&&((B.nfx.debuffs||[]).length||(B.nfx.buffs||[]).length)?clone(B.nfx):null,dlv:dbLv(S.info),skills:unitSkills(K,B,(S.info&&S.info.lv)||0,now,{owner:ownerSkills(own,summonerSkill(S)),over:[L.us0,L.us1,L.us2,L.us3],overLv:L.usLv}),basic,meleeR:kind==='beast'?beastReach({p:look,s:1}):60,
    res:Object.fromEntries(RES.map(r=>[r[0],r[0]==='phys'?hs.pres:hs.mres])),fx:{rd:{}},state:'stand',st:now,st0:-1e9,alpha:1,born:now,next:now+400,face:fw>0?0:Math.PI,x,y,home:{x,y},
    stat:{dmg:0,heal:0,taken:0,healed:0,buffs:0,debuffs:0,casts:0,attacks:0,mpUsed:0,used:[0,0,0,0],kills:0,killLv:[]}};
  list.push(u); if(AR) AR.mkSide(u); else u.side=wsSide(u);
  FT.push({x,y:y-80,t:now,txt:u.name,col:'#bfe6ff'}); return u; }
function beastAtkMs(u){ if(u.npc){ const c=ENEMIES[u.npc], A=c&&(c.acts.strike1||c.acts.stand); return A?A.n*CMS:600; } if(!u.beast) return 760; const r=AT[u.beast], a=r&&AT[r.atk]||r; return a?a.n*a.ms:600; }
function unitHitMs(u){ if(u.beast){ const r=AT[u.beast], a=r&&AT[r.atk]||r; return ((a&&a.hitF)||5)*((a&&a.ms)||60); } return beastAtkMs(u)*0.45; }
function drawUnitAny(u,now){ return u.beast?drawBeastUnit(u,now):u.npc?drawNpcUnit(u,now):drawAlly(u,now); }
// an ally that looks like a training NPC: its own stand, run, attack, hurt and die pictures
function drawNpcUnit(u,now){ const c=ENEMIES[u.npc], im=c&&enemyImg(c.id); if(!c||!im.complete||!im.naturalWidth) return; const al=(u.alpha??1)*Math.min(1,(now-u.born)/300); if(al<=0.01) return;
  const t0=u.st0||u.st, act=u.state==='die'?'die':u.state==='hurt'?'hurt':u.state==='run'?'run':((u.state==='atk'||u.state==='cast')&&now-t0<beastAtkMs(u))?'strike1':'stand', A=c.acts[act]||c.acts.stand;
  let k=Math.floor((now-(act==='strike1'?t0:u.st))/CMS); k=(act==='die'||act==='hurt'||act==='strike1')?Math.min(A.n-1,k):k%A.n;
  const dd=pickDir(u.face||0,EDIRS), row=A.dirs[dd.d]??Object.values(A.dirs)[0];
  cx.save(); cx.globalAlpha=al; cx.fillStyle='rgba(0,0,0,.4)'; cx.beginPath(); cx.ellipse(u.x,u.y+2,24,8,0,0,7); cx.fill();
  cx.translate(u.x,u.y); if(dd.m) cx.scale(-1,1); const tc=u.tint?npcFrame(im,k*c.fw,row*c.fh,c.fw,c.fh,u.tint,u.npc+'|'+act+'|'+row+'|'+k):null; if(tc) cx.drawImage(tc,-c.ax,-c.ay); else cx.drawImage(im,k*c.fw,row*c.fh,c.fw,c.fh,-c.ax,-c.ay,c.fw,c.fh); cx.restore(); }
// a small picture of an ally's look (catalogue cards, the piece picker, layer rows)
function unitThumb(ctx,look,now,W,H,tint){ ctx.clearRect(0,0,W,H); const kind=unitKind(look); if(kind==='beast'){ fitDraw(ctx,look,now,W,H,false,undefined,undefined,undefined,tint); return; }
  const c=kind==='npc'?ENEMIES[look]:kind==='hero'?CASTERS[look]:null; if(!c) return; const im=kind==='npc'?enemyImg(c.id):casterImg(c.id); if(!im.complete||!im.naturalWidth) return;
  const A=c.acts.stand, dd=pickDir(0,kind==='npc'?EDIRS:CDIRS), row=A.dirs?(A.dirs[dd.d]??Object.values(A.dirs)[0]):A.row, k=Math.floor(now/CMS)%A.n, sc=Math.min(W/c.fw,H/c.fh)*1.15;
  ctx.save(); ctx.translate(W/2-(c.fw/2-c.ax)*sc,H*0.92-(c.fh-c.ay)*sc); if(dd.m) ctx.scale(-1,1); const tc=tint?npcFrame(im,k*c.fw,row*c.fh,c.fw,c.fh,tint,c.id+'|stand|'+row+'|'+k):null; ctx.drawImage(tc||im,tc?0:k*c.fw,tc?0:row*c.fh,c.fw,c.fh,-c.ax*sc,-c.ay*sc,c.fw*sc,c.fh*sc); ctx.restore(); }
function thumbDraw(ctx,id,now,W,H,...rest){ if(String(id).startsWith('ally:')&&!beastDoc(id.slice(5))&&id!=='ally:new'){ return; } if(id==='ally:new'){ unitThumb(ctx,'B01',now,W,H); return; } if(String(id).startsWith('look:')){ unitThumb(ctx,id.slice(5),now,W,H,rest[4]); return; } if(String(id).startsWith('ally:')){ const K=beastDoc(id.slice(5)); unitThumb(ctx,beastCfg(K).p,now,W,H,tintOf(beastCfg(K))); return; } fitDraw(ctx,id,now,W,H,...rest); }
// the workshop: the beast fights the training targets next to the hero; it casts its skill only while the stage is playing
// how close an ally must be for a skill: a melee bite its body's reach, a ranged one its range, other skills as before
function unitReach(u,s){ const K=s.K; if(s.bite) return K.atk==='melee'?(u.meleeR||60):(+K.range||BITE_RANGE); return K.atk!=='melee'&&+K.range>0?+K.range:u.hs.range; }
// an ally casts in the workshop: a skill, its bite, or its basic attack (a basic: power 100, no name shown, no cooldown of its own)
function wsUnitCast(u,s,foe,now,T){ const K=s.K, S2=Object.create(u.side); S2.info={power:s.basic?100:(+K.power||100),lv:s.tier,dlv:s.lvl??(s.basic?u.dlv||0:s.tier),inst:1,dtype:skillDtype(K),fx:K.fx||{},buffs:s.basic?[]:(K.buffs||[]),sid:K.id+'@'+u.id}; S2.main=foe;
  u.state='atk'; u.st0=now; if(!s.basic){ u.stat.casts++; applyBuffs(u,'self',now,S2.info,S2); }
  for(const l of tie(s.basic?withHitFx(expandCombos(clone(K.tiers[s.tier]||[])),u):expandCombos(clone(K.tiers[s.tier]||[]))).filter(l=>l&&l.d!=='dash')) spawn(l,T+(s.basic?60:120),{sc:S2});
  if(s.basic){ if(u.nfx&&(u.nfx.buffs||[]).length) applyList(u,u.nfx.buffs,'nfxb|'+u.id,now,false,null,0); return; }
  s.ready=now+(s.cd?s.cd:Math.max(UNIT_MIN_CD,cdOf(K,s.tier)||0))*1000/speed; u.nextCast=now+unitCastGap(u)/speed; u.next=now+1000/u.hs.aspd/speed; FT.push({x:u.x,y:u.y-80,t:now,txt:s.bite?K.name:((tierName&&tierName(K,s.tier))||K.name),col:s.bite?'#ffd6a0':'#bfe6ff'}); }
function updateSums(now,dt,T){ if(!SUMS.length) return;
  for(const u of SUMS){ if(u.state==='die'){ u.alpha=Math.max(0,1-(now-u.st)/700); continue; }
    friendTicks(u,now); buffTick(u,now); if(!alive(u)) continue; const F=u.fx;
    u.hp=Math.min(u.max,u.hp+(u.hs.hpr||0)*dt*healEff(u,now)/100); u.mp=Math.min(u.mpMax,u.mp+(u.hs.mpr||0)*dt);
    pullDrift(u,now,dt); if(F.stun&&now<F.stun) continue;
    if(u.biteAt&&now>=u.biteAt){ const q=u.biteQ; u.biteAt=0; if(q&&alive(q)&&q.state!=='gone'){ const cm=rollCrit(u,now), raw=u.hs.patk*(0.9+Math.random()*0.2)*(cm||1)*Math.max(0,1+buffSum(u,'dmg',now)/100), d=COMBAT.resisted(raw,resOf(q,'phys',now));
      q.lastBy=u; hurt(q,d,now,'#e8e2d0',cm); unitHitFx(u,q,now,raw); u.stat.dmg+=d; STAT.dmg+=d; STAT.hits++; showStat(); } }
    if(u.state==='atk'&&now-u.st0<beastAtkMs(u)) continue;
    let foe=null; for(const q of TG) if(alive(q)&&q.state!=='gone'&&q.state!=='die'&&(q.alpha??1)>0.5&&(!foe||gdist(u,q)<gdist(u,foe))) foe=q;
    if(!foe){ const h={x:CASTER.x+50,y:CASTER.y+28}; if(gdist(u,h)>30){ if(u.state!=='run'){ u.state='run'; u.st=now; } u.face=gang(u,h); moveTo(u,h,u.hs.move*slowMult(u,now),dt); } else if(u.state!=='stand'){ u.state='stand'; u.st=now; } continue; }
    u.face=gang(u,foe); const s=now>=(u.nextCast||0)?u.skills.find(s=>now>=s.ready):null, reach=s?unitReach(u,s):u.hs.range;
    if(s&&playing&&gdist(u,foe)<=reach){ wsUnitCast(u,s,foe,now,T); continue; }
    const need=s&&playing?Math.min(reach,u.hs.range):u.hs.range;   /* walk to the reach of a ready skill (a melee bite), else of its normal attack */
    if(gdist(u,foe)>need){ if(u.state!=='run'){ u.state='run'; u.st=now; } const k=Math.min(0.9,(need*0.85)/Math.max(1,gdist(u,foe))); moveTo(u,{x:foe.x+(u.x-foe.x)*k,y:foe.y+(u.y-foe.y)*k},u.hs.move*slowMult(u,now),dt); continue; }
    if(u.state!=='stand'){ u.state='stand'; u.st=now; }
    if(now>=u.next){ u.state='atk'; u.st0=now; u.stat.attacks++; u.next=now+1000/Math.max(0.2,u.hs.aspd*(1+buffSum(u,'aspd',now)/100))/speed;
      if(u.basic&&playing) wsUnitCast(u,u.basic,foe,now,T); else { u.biteAt=now+unitHitMs(u)/speed; u.biteQ=foe; } } }
  for(let i=SUMS.length-1;i>=0;i--) if(SUMS[i].state==='die'&&now-SUMS[i].st>800) SUMS.splice(i,1); }
// drawing: run pictures while moving, the attack pictures while biting or casting, the first run picture when standing; it
// shakes while flinched or stunned and fades when it falls
const BEAST_WALK_V=70, BEAST_WALK_REF=55, BEAST_RUN_REF=120;   // px/s: under 70 it walks; the pictures are timed for 55 (walk) and 120 (run)
function drawBeastUnit(u,now){ const run=AT[u.beast]; if(!run) return; const atk=AT[run.atk]||run; const al=(u.alpha??1)*Math.min(1,(now-u.born)/300); if(al<=0.01) return; drawPull(u,now);
  // gait from how fast it really moves: standing still = its idle, slow = walk, fast = run; the legs advance with the ground covered
  const dtm=Math.min(100,Math.max(1,now-(u._lt||now-16))), v=u._lt?Math.hypot(u.x-u._lx,u.y-u._ly)/dtm*1000:0; u._lx=u.x; u._ly=u.y; u._lt=now; u._v=(u._v||0)*0.8+v*0.2;
  const age=now-u.st0, inA=u.state==='atk'&&age<atk.n*atk.ms, WK=AT[run.walk], ST=AT[run.stand], moving=u._v>12&&u.state!=='die';
  let a, id, k;
  if(inA){ a=atk; id=run.atk||u.beast; k=Math.min(a.n-1,Math.floor(age/a.ms)); }
  else if(moving){ const fast=!WK||u._v>BEAST_WALK_V; a=fast?run:WK; id=fast?u.beast:run.walk; if(u._g!==id){ u._g=id; u._ph=0; }
    u._ph=(u._ph||0)+dtm/a.ms*Math.max(0.45,Math.min(1.8,u._v/(fast?BEAST_RUN_REF:BEAST_WALK_REF))); k=Math.floor(u._ph)%a.n; }
  else if(ST){ a=ST; id=run.stand; k=Math.floor(now/ST.ms)%ST.n; }
  else { a=run; id=u.beast; k=0; }
  const d8=((Math.round(((u.face||0)-Math.PI/2)/(Math.PI/4))%8)+8)%8, G=d8<=4?d8:8-d8, F=u.fx||{};
  const shake=(F.stun&&now<F.stun)||(u.state==='hurt'&&now-u.st<350)?Math.sin(now/28)*3:0, w=Math.min(70,(run.bw||run.fw)*0.3);
  cx.save(); cx.fillStyle=`rgba(0,0,0,${0.35*al})`; cx.beginPath(); cx.ellipse(u.x,u.y+2,w,w*0.3,0,0,7); cx.fill(); cx.restore();
  drawPiece(cx,id,k,u.x+shake,u.y,1,0,al,false,d8<=4?1:-1,1,G,u.tint||undefined); }
// ---------- summoned beasts (pieces) ----------
// States: run (to its target), atk (one bite: the attack picture; the hit lands at a.hitF), wait (a short pause), leave (runs back
// towards where it came from and fades). A fallen target is replaced by the nearest living foe; with none left, it leaves.
function beastReach(e){ const a=AT[e.p]; return Math.max(34,(a?a.bw||a.fw:80)*0.42*(e.s||1)); }
function beastStep(e,T,now){ const B=e.beast, run=AT[e.p]; if(!run||T<e.t) { if(B) B.lt=T; return; } const atk=AT[run.atk]||run, S=sideOf(e), dt=Math.max(0,Math.min(100,T-B.lt))/1000; B.lt=T;
  if(B.st==='leave'){ const st=B.spd*dt; e.x+=Math.cos(B.face)*st; e.y+=Math.sin(B.face)*st/2; return; }
  const leave=()=>{ B.st='leave'; B.lv=T; e.end=Math.min(e.end,T+450); e.dmDone=1; const o=S.me; B.face=o&&gdist(o,e)>20?gang(e,o):B.face+Math.PI; };
  if(!B.q||!alive(B.q)){ const L=S.T.filter(alive); B.q=L.length?L.reduce((b,q)=>gdist(q,e)<gdist(b,e)?q:b):null; if(!B.q){ leave(); return; } if(B.st==='atk'&&!B.hd) B.st='run'; }
  if(T-e.t>B.max&&B.st!=='atk'){ leave(); return; }
  const q=B.q, d=gdist(e,q), reach=beastReach(e); B.face=gang(e,q);
  if(B.st==='run'){ if(d<=reach){ B.st='atk'; B.at=T; B.hd=0; } else { const st=Math.min(d-reach+1,B.spd*dt*Math.max(0.1,1+(S.me?buffSum(S.me,'move',performance.now())/100:0))); e.x+=Math.cos(B.face)*st; e.y+=Math.sin(B.face)*st/2; } return; }
  if(B.st==='atk'){ const len=atk.n*atk.ms;
    if(!B.hd&&T>=B.at+(atk.hitF??Math.round(atk.n*0.55))*atk.ms){ B.hd=1; const R=e.R;
      if(R&&R.x>0&&(e.c||0)<R.x){ if(R.type==='aoe'){ const rad=R.areaR!=null?R.areaR:Math.max(60,reach); S.T.filter(q2=>alive(q2)&&gdist(q2,q)<=rad).forEach(q2=>deal(q2,e,now)); } else deal(q,e,now); e.c=(e.c||0)+1; e.trg=e.trg??T; }
      spawnFx(e,q,T); }
    if(T>=B.at+len){ B.n++; if(B.n>=B.bites){ leave(); return; } B.st='wait'; B.wt=T; } return; }
  if(B.st==='wait'&&T>=B.wt+B.gap){ if(d>reach*1.2) B.st='run'; else { B.st='atk'; B.at=T; B.hd=0; } } }
function beastPose(e,T,age){ const B=e.beast, run=AT[e.p], atk=AT[run.atk]||run, inA=B.st==='atk';
  const a=inA?atk:run, k=inA?Math.min(a.n-1,Math.floor((T-B.at)/a.ms)):B.st==='wait'?0:Math.floor(age/run.ms)%run.n, fr=inA?(k<a.n-1?(T-B.at)/a.ms-k:0):B.st==='wait'?0:(age/run.ms)%1;
  const d8=((Math.round((B.face-Math.PI/2)/(Math.PI/4))%8)+8)%8, G=d8<=4?d8:8-d8;
  let al=e.a??1; if(e.fadeIn&&age<e.fadeIn) al*=age/e.fadeIn; if(B.st==='leave') al*=Math.max(0,1-(T-B.lv)/450);
  const P={e,k,x:e.x,y:e.y,r:0,mid:false,al,fx:d8<=4?1:-1,fy:1,g:G,pid:inA&&run.atk?run.atk:e.p,fr};
  if(e.ghost){ const h=e._gh||(e._gh=[]); if(h.length&&h[h.length-1].T>T) h.length=0; h.push({T,P}); const keep=T-(e.ghost+1)*e.ghostGap-40; while(h.length>2&&h[1].T<keep) h.shift(); }
  return P; }
// ---------- which impact pieces happen ----------
// Each impact piece has a chance (hPct, default 100). Pieces without a group roll on their own, so several can happen together.
// Pieces sharing a group name (hGrp) are exclusive: one roll picks at most one of them, each taking its chance as its share;
// shares below 100 in total leave the rest for "none of them", above 100 they are scaled down to fit.
// how likely one impact piece is to happen at an impact, given its siblings (for the damage estimate and balancing)
function hitProb(h,sibs){ const g=(h.hGrp||'').trim(); if(!g) return hitPct(h)/100; const tot=(sibs||[]).filter(x=>x&&(x.hGrp||'').trim()===g).reduce((a,x)=>a+hitPct(x),0); return tot>0?hitPct(h)/Math.max(100,tot):0; }
function hitPct(h){ return h.hPct==null||h.hPct===''?100:Math.max(0,Math.min(100,+h.hPct||0)); }
function pickHits(list,rnd=Math.random){ if(!list||!list.length) return []; const on=new Set(), G={};
  for(const h of list){ if(!h||isDrop(h)||isRide(h)) continue; const g=(h.hGrp||'').trim(), c=hitPct(h); if(g){ (G[g]||(G[g]=[])).push([h,c]); continue; } if(c>=100||rnd()*100<c) on.add(h); }
  for(const ms of Object.values(G)){ const tot=ms.reduce((a,m)=>a+m[1],0); let r=rnd()*Math.max(100,tot); for(const [h,c] of ms){ if(r<c){ on.add(h); break; } r-=c; } }
  return list.filter(h=>on.has(h)); }
function spawnFx(e,q,T){ if(e.L.hit&&e.L.hit.length) pickHits(e.L.hit).forEach(h=>spawn(h,T,{src:{x:q.x,y:q.y},tg:{x:q.x,y:q.y},child:1,sc:e.sc})); }
function figure(x,y,col){
  cx.save(); cx.translate(x,y);
  cx.fillStyle='rgba(0,0,0,.45)'; cx.beginPath(); cx.ellipse(0,2,26,8,0,0,7); cx.fill();
  cx.fillStyle='#1b1d19'; cx.strokeStyle=col; cx.lineWidth=2;
  cx.beginPath(); cx.moveTo(-17,0); cx.lineTo(-10,-46); cx.lineTo(10,-46); cx.lineTo(17,0); cx.closePath(); cx.fill(); cx.stroke();
  cx.beginPath(); cx.arc(0,-56,10,0,7); cx.fill(); cx.stroke();
  cx.beginPath(); cx.moveTo(8,-40); cx.lineTo(34,-56); cx.stroke(); cx.restore();
}
function dummy(q){
  cx.save(); cx.translate(q.x,q.y);
  cx.fillStyle='rgba(0,0,0,.45)'; cx.beginPath(); cx.ellipse(0,2,22,7,0,0,7); cx.fill();
  cx.fillStyle='#5b4632'; cx.fillRect(-4,-60,8,60); cx.fillStyle='#7a6040'; cx.fillRect(-20,-46,40,8);
  cx.beginPath(); cx.arc(0,-68,10,0,7); cx.fill(); cx.restore();
}
function ground(){ if(!GROUND) makeGround(); cx.drawImage(GROUND,0,0); }
function drawStage(now){
  const dt=Math.min(0.1,Math.max(0,(now-(lastNow||now))/1000))*speed; lastNow=now;
  const AR=(typeof ARENA!=='undefined'&&ARENA.on)?ARENA:null;
  ground(); if(AR) AR.update(now,dt); else { updateEnemies(now,dt); updateAllies(now,dt); updateSums(now,dt,playing?(now-tStart)*speed:0); if(SPOT||usesSpot(playLayers)) drawSpot(); }
  const T=playing?(now-tStart)*speed:0;
  // caster chases its target until it is within reach
  if(AR){}
  else if(playing&&PHASE==='approach'){
    if(!alive(MAIN)) MAIN=pickMain(CASTER);
    const d=gdist(CASTER,MAIN); CFACE=gang(CASTER,MAIN);
    if(d<=APP.reach||T-(APP.ap||0)>8000) beginCast(T);
    else { const st=Math.min(d-APP.reach+1,RUN_PX*(buffSum(CASTER,'root',performance.now())?0:Math.max(0.1,1+buffSum(CASTER,'move',performance.now())/100))*dt); CASTER.x+=Math.cos(CFACE)*st; CASTER.y+=Math.sin(CFACE)*st/2; }
  } else if(!playing||PHASE==='cast'){ if(alive(MAIN)&&!(playing&&T>=APP.ms&&T<APP.ms+poseLen())) faceTo(MAIN); }
  if(playing) for(const e of inst) if(e.aimer) reaim(e,T);
  for(const e of inst) if(e.kind==='ev'&&!e.done&&T>=e.t){e.done=1;e.fn();}
  let off={x:0,y:0}, mode=playing&&PHASE==='approach'?'run':'', flip=false;
  for(const e of inst){ if(e.kind==='dash'&&T>=e.t){const u=Math.min(1,(T-e.t)/(e.end-e.t)); off={x:e.dx*u,y:e.dy*u}; if(u<1) mode='run';}
    if(e.kind==='ret'&&T>=e.t){const u=Math.min(1,(T-e.t)/(e.end-e.t)); off={x:e.dx*(1-u),y:e.dy*(1-u)}; if(u<1){ mode='run'; flip=true; }} }
  if(playing) companions(T);
  for(const e of inst) if(e.lead){ e.t=e.lead.t; e.end=e.lead.end; if(e.lead.gone&&!e.gone){ e.gone=1; e.last=e.lead.last&&{x:e.lead.last.x+e.ox,y:e.lead.last.y+e.oy}; } }
  if(inst.some(e=>e.fol&&e.fol.lag)) for(const q of [CASTER,...TG,...(typeof AL!=='undefined'?AL:[]),...(AR?AR.units:[])]){ const tr=q.trail||(q.trail=[]); if(tr.length&&tr[tr.length-1].T>T) tr.length=0; tr.push({T,x:q.x,y:q.y}); while(tr.length&&tr[0].T<T-4000) tr.shift(); }
  for(const e of inst) if(e.fol){ const q=e.fol.q; if(alive(q)){ const p=e.fol.lag?trailAt(q,T-e.fol.lag):q; e.x=p.x+e.fol.dx; e.y=p.y+e.fol.dy; } else if(e.end>T) e.end=Math.max(e.t,T); }
  for(const e of inst) if(e.lead&&!e.move){ e.x=e.lead.x+e.ox; e.y=e.lead.y+e.oy; e.end=e.lead.end; }
  if(inst.some(e=>e.untilEnd)){ let m=0; for(const o of inst) if(!o.untilEnd&&!o.dropped&&!o.lead){ const oe=o.kind==='ev'?(o.done?0:o.t+50):(o.end||0); if(oe>m) m=oe; }
    for(const e of inst) if(e.untilEnd) e.end=Math.max(e.t+400,m); }
  // where each flying piece is now: kept, so one that lands or touches somebody stays there (its target may fall in this very frame)
  for(const e of inst) if(e.move&&e.p&&!e.gone&&!e.landed&&T>=e.t){ e.at=e.move(Math.min(1,(T-e.t)/Math.max(1,e.end-e.t))); if(T>=e.end) e.landed=1; }
  // attacking continuously: a new attack starts every Frame/đòn frames; walk again first if the target is out of reach
  if(!AR&&playing&&PHASE==='cast'&&contOn()&&T>=APP.ms+Math.max(atkMs(),(+CD_OF()||0)*1000)){
    if(!alive(MAIN)) MAIN=pickMain(CASTER);
    if(APP.walk&&gdist(CASTER,MAIN)>APP.reach){ PHASE='approach'; APP.ap=T; } else beginCast(T); }
  if(playing&&(contOn()||AR)&&now-(drawStage.pr||0)>500){ drawStage.pr=now; if(!AR) showStat(); // drop finished pieces so a long fight stays fast
    inst=inst.filter(e=>e.kind==='ev'?!e.done:(e.kind==='dash'||e.kind==='ret')?T<e.end+200:!(e.end!=null&&T>artEnd(e)+400&&!(e.R&&e.R.x>0&&!e.dmDone&&(e.lock||e.per||e.trg!=null)))); }
  if(playing) combat(T,now);
  pendingHits(now);
  const live=inst.filter(e=>e.p&&T>=e.t&&T<artEnd(e));
  for(const e of live) if(e.snd&&!e.sp){ e.sp=1; if(T-e.t<250) playSnd(e.snd); }
  const pose=e=>{ const age=T-e.t, a=AT[e.p]; if(!a) return null; if(e.beast) return beastPose(e,T,age);
    const aa=T-(e.a0??e.t), k=Math.floor(aa/a.ms), fr=aa/a.ms-k; if(!e.loopAnim&&k>=a.n) return null;
    let x=e.x,y=e.y,r=0,mid=false;
    if(e.chop){ const C=e.chop, th=chopTh(C,age);
      e.rot=(th-C.th0)*180/Math.PI||1e-4; const cs=Math.cos(th-C.th0), sn=Math.sin(th-C.th0);
      x=C.piv.x-(C.hx*cs-C.hy*sn)-C.cxo; y=C.piv.y-(C.hx*sn+C.hy*cs)-C.cyo; }
    let g, wT, along=false; if(e.faceW==null) e.faceW=CFACE;
    if(e.move){const u=Math.min(1,age/(e.end-e.t)); let wq; [x,y,r,wq]=(e.gone||e.landed)&&e.at||e.move(u); const fl=(e.turn||e.dir)?r:null; if(e.turn) r-=(e.face||0)*Math.PI/180; else if(!e.dir||a.dirs<=1) r=0; mid=!!(e.turn||(e.dir&&a.dirs>1)||e.centre);
      if(e.fixed) r=0;
      if(a.dax){ if(e.rot||e.fixed){ wT=0; } else { wT=fl!=null?(wq??worldOfScreen(fl)):e.faceW; along=fl!=null; } r=0; } }
    // directional art: take the nearest of the game's views; a piece moving along a path also turns its picture by the small
    // rest (at most half a step) so its long axis lines up exactly with the heading: on an orbit both ends of a long piece then
    // follow their rings together. Standing pieces (and orbit "keep facing") stay upright in their view.
    // "Point on the ground" (yaw) picks another of the game's views; "Turn the art once" (rot) then turns the picture on screen.
    // A piece with "Turn the art once" keeps that picture: the right-facing view (as in the catalogue), turned on screen, wherever it goes.
    if(a.dax){ if(wT==null) wT=(e.rot||e.fixed)?0:e.faceW; wT+=(e.yaw||0)*Math.PI/180; g=dirOf(a,wT);
      if(e.mir) g=mirDir(a,g,e.mir); else if(along) r+=scrOfWorld(wT)-scrOfWorld(Math.PI/2+g*2*Math.PI/a.dirs);
      if(e.rot){ if(!mid){ x+=(a.fw/a.s/2-a.dax[g])*(e.s||1); y+=(a.fh/a.s/2-a.day[g])*(e.s||1); mid=true; } r+=e.rot*Math.PI/180; }
      e.g_=g; }
    if(e.follow){x+=off.x;y+=off.y;}
    let al=e.a??1; if(e.fadeIn&&age<e.fadeIn) al*=age/e.fadeIn; if(e.fade&&artEnd(e)===e.end){const left=e.end-T; if(left<300) al*=Math.max(0,left/300);}
    if((e.rot||e.mir)&&!a.dax){ if(!mid){ x+=(a.fw/a.s/2-a.ax)*(e.s||1); y+=(a.fh/a.s/2-a.ay)*(e.s||1); mid=true; } r+=(e.rot||0)*Math.PI/180; }
    let fx=e.mir==='h'?-1:1,fy=e.mir==='v'?-1:1; if(e.flip){ const ph=age/1000*(e.flipSpd||2)*2*Math.PI; if(e.flip.includes('x')) fx*=Math.cos(ph); if(e.flip.includes('y')) fy*=Math.cos(e.flip==='xy'?ph*0.77:ph); mid=true; }
    const P={e,k,x,y,r,mid,al,fx,fy,g,fr:(e.loopAnim||k+1<a.n)?fr:0}; if(e.rise&&age<e.rise){ const u=age/e.rise-1, c1=1.4; P.sc=(e.s||1)*Math.max(0.02,1+(c1+1)*u*u*u+c1*u*u); }   // grows out of the ground with a small overshoot
    if(e.ghost){ const h=e._gh||(e._gh=[]); if(h.length&&h[h.length-1].T>T) h.length=0; h.push({T,P}); const keep=T-(e.ghost+1)*e.ghostGap-40; while(h.length>2&&h[1].T<keep) h.shift(); }
    return P; };
  // afterimages: earlier places of the piece, fainter the older they are
  const drawGhosts=P=>{ const e=P.e, h=e._gh; if(!h||h.length<2) return; const Tn=h[h.length-1].T;
    for(let i=e.ghost;i>=1;i--){ const want=Tn-i*e.ghostGap; let o=null; for(let j=h.length-1;j>=0;j--) if(h[j].T<=want){ o=h[j].P; break; } if(!o) continue;
      if(Math.abs(o.x-P.x)<1&&Math.abs(o.y-P.y)<1&&Math.abs(o.r-P.r)<0.01) continue;
      const f=e.ghost>1?(i-1)/(e.ghost-1):0, op=((e.ghostA0??60)+((e.ghostA1??10)-(e.ghostA0??60))*f)/100;   // the nearest copy at the first opacity, the oldest at the second
      if(op>0.004) drawPiece(cx,o.pid||e.p,o.k,o.x,o.y,o.sc??e.s,o.r,P.al*op,o.mid,o.fx,o.fy,o.g,e.tint); } };
  const drawP=P=>{ if(P.e.beast){ const a=AT[P.pid]||AT[P.e.p], w=Math.min(70,a.fw*0.3)*(P.e.s||1); cx.fillStyle=`rgba(0,0,0,${0.3*P.al})`; cx.beginPath(); cx.ellipse(P.x,P.y+2,w,w*0.3,0,0,7); cx.fill(); }
    if(P.e.ghost) drawGhosts(P); const id=P.pid||P.e.p, a=AT[id], sc=P.sc??P.e.s;
    if(BLEND&&a&&a.n>1&&P.fr>0.04){ const k2=(P.k+1)%a.n, f=P.fr;   // glow pieces add up (the two weights make one); solid ones get the next picture faded in on top
      drawPiece(cx,id,P.k,P.x,P.y,sc,P.r,P.al*(a.add?1-f:1),P.mid,P.fx,P.fy,P.g,P.e.tint); drawPiece(cx,id,k2,P.x,P.y,sc,P.r,P.al*f,P.mid,P.fx,P.fy,P.g,P.e.tint); }
    else drawPiece(cx,id,P.k,P.x,P.y,sc,P.r,P.al,P.mid,P.fx,P.fy,P.g,P.e.tint); };
  const PS=live.map(pose).filter(Boolean);
  PS.filter(P=>P.e.ground).forEach(drawP);
  // soft shadows under flying pieces
  for(const P of PS) if(!P.e.ground&&P.e.move&&P.e.L&&P.e.L.d!=='sky'){ const a=AT[P.e.p], w=Math.min(40,Math.max(a.fw,a.fh)/a.s*P.e.s*0.25); cx.fillStyle=`rgba(0,0,0,${0.22*P.al})`; cx.beginPath(); cx.ellipse(P.x,P.y+35,w,w*0.35,0,0,7); cx.fill(); }
  if(!AR&&playing&&PHASE==='approach'){ cx.save(); cx.setLineDash([6,6]); cx.strokeStyle='rgba(255,255,255,.3)'; cx.lineWidth=1.5; cx.beginPath(); cx.ellipse(MAIN.x,MAIN.y,APP.reach,APP.reach*0.5,0,0,7); cx.stroke(); cx.restore(); }
  // everything standing up is drawn back to front
  const col=(typeof skillHex==='function'&&typeof W!=='undefined'&&W)?skillHex(W):'#e8b23a';
  const items=[...(AR?AR.units.map(u=>({k:u.y,f:()=>drawAlly(u,now)})):[...TG.map(q=>({k:q.y,f:()=>drawEnemy(q,now)})),...(alliesOn()?AL.map(a=>({k:a.y,f:()=>drawAlly(a,now)})):[]),...SUMS.map(u=>({k:u.y,f:()=>drawUnitAny(u,now)})),{k:CASTER.y+off.y,f:()=>drawCaster(T,CASTER.x+off.x,CASTER.y+off.y,col,mode,flip)}]),
    ...PS.filter(P=>!P.e.ground).map(P=>({k:P.e.beast?P.y:P.y+(P.e.move?35:30),f:()=>drawP(P)}))];
  items.sort((a,b)=>a.k-b.k).forEach(it=>it.f());
  if(GFRONT) cx.drawImage(GFRONT,0,0);
  if(AR) AR.bars(now); else { TG.forEach(hpBar); if(alliesOn()) AL.forEach(a=>allyBar(a)); SUMS.forEach(u=>{ if(alive(u)) allyBar(u,u.name); }); }
  if(!AR&&(CASTER.max&&CASTER.hp<CASTER.max||CASTER.fx&&(CASTER.fx.hot||CASTER.fx.buffs||healEff(CASTER,performance.now())!==100))) allyBar(CASTER,'Hero');
  FT=FT.filter(f=>now-f.t<900); for(const f of FT){ const u=(now-f.t)/900; cx.save(); cx.globalAlpha=1-u*u; cx.font=f.big?'bold 20px system-ui,sans-serif':'bold 15px system-ui,sans-serif'; cx.textAlign='center'; cx.lineWidth=3; cx.strokeStyle=isDarkHex(f.col)?'rgba(255,255,255,.85)':'rgba(0,0,0,.8)'; cx.strokeText(f.txt,f.x,f.y-u*40); cx.fillStyle=f.col||'#ffd36b'; cx.fillText(f.txt,f.x,f.y-u*40); cx.restore(); }
  if(!AR&&playing&&PHASE!=='approach'){
    const last=Math.max(0,...inst.filter(e=>e.end).map(artEnd), ...inst.filter(e=>e.kind==='ev').map(e=>e.t+50));
    const owed=inst.some(e=>e.R&&e.R.x>0&&!e.dmDone&&(e.lock||e.per||e.trg!=null||T<e.end));
    if(!contOn() && T>last+200 && inst.every(e=>e.kind!=='ev'||e.done) && (!owed||T>last+15000) && !SUMS.some(alive)){ /* summoned beasts keep the fight going */ playing=false; PHASE='idle'; const lp=document.getElementById('loop'); if(lp&&lp.checked&&view!=='catalog') waitTimer=setTimeout(()=>{ if(!playing&&view==='skills'&&playLayers) play(playLayers); },900); }
  }
}

// ---------- data: classes and skills ----------
// ---------- page by page: long lists show a few cards at a time (fewer pictures to draw and keep in memory) ----------
const PAGER={ on:{}, pages:{}, def:{pick:20,pieces:20,kt:20,units:10,heroes:10},
  per(k){ const d=this.def[k]||5; try{ return +localStorage.getItem('ws_per_'+k)||d; }catch(e){ return d; } },
  setPer(k,n){ try{ localStorage.setItem('ws_per_'+k,String(n)); }catch(e){} },
  slice(k,list){ const per=this.per(k), pages=Math.max(1,Math.ceil(list.length/per)); let pg=this.pages[k]||0; pg=Math.max(0,Math.min(pages-1,pg)); this.pages[k]=pg; return list.slice(pg*per,pg*per+per); },
  draw(k,total,holders){ const per=this.per(k), pages=Math.max(1,Math.ceil(total/per)), pg=this.pages[k]||0;
    const h=total>Math.min(5,per)||per!==5?`<div class="pager" data-pager="${k}"><button class="btn sm" data-pg="-1" ${pg<=0?'disabled':''}>‹ Previous</button><span class="status">Page ${pg+1} of ${pages} · ${total} in all</span><button class="btn sm" data-pg="1" ${pg>=pages-1?'disabled':''}>Next ›</button><label class="status">Per page <select data-pgper>${[5,10,20,50].map(n=>`<option ${n===per?'selected':''}>${n}</option>`).join('')}</select></label></div>`:'';
    for(const id of holders){ const el=document.getElementById(id); if(el) el.innerHTML=h; } },
  reset(k){ this.pages[k]=0; } };
document.addEventListener('click',e=>{ const b=e.target.closest('[data-pager] [data-pg]'); if(!b||b.disabled) return; const box=b.closest('[data-pager]'), k=box.dataset.pager;
  PAGER.pages[k]=(PAGER.pages[k]||0)+(+b.dataset.pg); PAGER.on[k]&&PAGER.on[k]();
  const hold=box.parentElement; if(hold&&/2$/.test(hold.id)){ const top=document.getElementById(hold.id.slice(0,-1)); if(top) top.scrollIntoView({block:'start'}); } });
document.addEventListener('change',e=>{ const sel=e.target.closest('[data-pager] [data-pgper]'); if(!sel) return; const k=sel.closest('[data-pager]').dataset.pager; PAGER.setPer(k,+sel.value); PAGER.pages[k]=0; PAGER.on[k]&&PAGER.on[k](); });
// ---------- hero looks: a hero built from armor, helmet and weapon (JX1 parts) ----------
// JX1 draws a player from parts (head, hair, body, both hands, both weapons) picked by the equipped items. The weapon type
// picks the animation set (unarmed, one-hand, long two-hand, dual, darts) and its two attacks (thrust / cut / pull / pound /
// throw). h/looks.json holds that research, h/<g>/<part>.json each look's frames, h/order.json the game's draw order.
// A saved look is baked once into a caster sheet (rows: stand, walk, run, cast, strike1, strike2, hurt, die, sit, jump) and put in CASTERS,
// so the Skill builder, the Arena and the Team game draw it like the other casters.
const HLOOK={ meta:null, order:null, parts:{}, pics:{}, tints:{}, cv:{}, sig:{}, saved:{}, fromDb:false,
  PID:{0:'head',1:'hair',5:'body',6:'lhand',7:'rhand',8:'lweap',9:'rweap'},
  GROUP:{head:'head',hair:'head',body:'clothes',lhand:'clothes',rhand:'clothes',lweap:'weapon',rweap:'weapon'},
  WEAP:{none:{n:'Unarmed / gauntlets',cls:'free',rows:[0],atk:['attack','attack']},
    sword:{n:'Sword (kiếm)',cls:'melee',rows:[1,2,3,20,21],atk:['thrust','cut']},
    blade:{n:'Blade (đao)',cls:'melee',rows:[4,5,6,22,23],atk:['cut','thrust']},
    dart:{n:'Darts / throwing knives (ám khí)',cls:'dart',rows:[19],atk:['throw','throw']},
    spear:{n:'Spear (thương) *',cls:'range',rows:[7,8,9,24,25],atk:['thrust','cut']},
    staff:{n:'Staff (côn / bổng) *',cls:'range',rows:[10,11,12,26,27],atk:['cut','thrust']},
    dual:{n:'Dual blades (song đao / kiếm) *',cls:'double',rows:[13,14,15,28,29],atk:['pull','pound']},
    hammer:{n:'Dual hammers (song chùy) *',cls:'double',rows:[16,17,18,30,31],atk:['pound','pull']}},
  ATKN:{attack:'punch',thrust:'thrust',cut:'cut',pull:'cross-slash',pound:'smash',throw:'throw'},
  SECT_ROWS:{shaolin:[47,21],tianwang:[48,22],emei:[49,23],wudu:[50,24],gaibang:[51,25],tianren:[52,26],wudang:[53,27]},
  // h/index.json: the research (looks), the draw order, every part's frames, and where each picture sits in h/<g>.bin
  init(){ if(!this.ready) this.ready=fetch(ART+'h/index.json').then(r=>{ if(!r.ok) throw new Error('h/index.json '+r.status); return r.json(); }).then(x=>{ this.meta=x.looks; this.order=x.order; this.idx=x; }); return this.ready; },
  part(g,p){ return Promise.resolve(this.idx.parts[g][p]); },
  // one picture out of the gender's bundle (base64 text, h/<g>.txt): only its bytes (a range request); if the server sends the whole file, keep it
  bytes(g,off,len){ const f=this.full||(this.full={});
    if(f[g]) return f[g].then(b=>b.slice(off,off+len));
    return fetch(ART+'h/'+g+'.txt',{headers:{Range:`bytes=${off}-${off+len-1}`}}).then(r=>{ if(!r.ok) throw new Error('h/'+g+'.txt '+r.status);
      if(r.status===206) return r.text(); f[g]=r.text(); return f[g].then(b=>b.slice(off,off+len)); }); },
  pic(g,p,base){ const k=g+'/'+p+'/'+base; if(!this.pics[k]) this.pics[k]=(async()=>{ const at=this.idx.pack[g][p+'/'+base]; if(!at) throw new Error('missing '+k);
      const txt=await this.bytes(g,at[0],at[1]), bin=atob(txt), u8=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u8[i]=bin.charCodeAt(i);
      const url=URL.createObjectURL(new Blob([u8],{type:'image/webp'}));
      const im=await new Promise((ok,no)=>{ const i=new Image(); i.onload=()=>ok(i); i.onerror=()=>no(new Error('bad picture '+k)); i.src=url; }); im._k=k; return im; })(); return this.pics[k]; },
  // which part rows a look uses; long and dual weapons only have animations for the base outfit in this game build
  rows(L){ const o=L.outfit||{k:'base'}, wk=(L.weapon||{}).k, w=this.WEAP[wk]||this.WEAP.none;
    const rowOf=(x,i)=>!x?0:x.k==='series'?3*Math.max(0,Math.min(6,+x.s||0))+Math.max(0,Math.min(2,+x.t||0)):x.k==='sect'?(this.SECT_ROWS[x.id]||[0,0])[i]:0;
    let body=rowOf(o,0), head=(!L.helm||L.helm.k==='match')?rowOf(o,1):rowOf(L.helm,1); const base=w.cls==='range'||w.cls==='double', forced=base&&(body!==0||head!==0);
    if(base){ body=0; head=0; } const wr=w.rows[Math.max(0,Math.min(w.rows.length-1,+((L.weapon||{}).t)||0))];
    return {body,lhand:body,rhand:body,head,hair:head,lweap:wr,rweap:wr,cls:w.cls,atk:w.atk,forced}; },
  colOf(cls,act){ const C=this.meta.classes; return cls==='dart'?(act==='throw'?'DartThrow':C.free.acts[act]):(C[cls].acts[act]); },
  fileOf(P,row,cls,act){ const L=P.looks[String(row)]; if(!L) return null; return (L[cls]||{})[act]||(cls==='dart'?(L.free||{})[act]:null)||null; },
  baseOf(fn){ return fn.replace(/_[a-z]{2}\d\d\.spr$/,'').replace(/_st\.spr$/,''); },
  // a recoloured copy of a part sheet: CSS-like hue-rotate, saturate and brightness, done on the pixels (works in every browser)
  tint(im,t){ if(!t||((+t.h||0)===0&&(t.s??1)==1&&(t.b??1)==1)) return im; const key=(im._k||im.src)+'|'+(+t.h||0)+'|'+(t.s??1)+'|'+(t.b??1);
    if(this.tints[key]) return this.tints[key]; const c=document.createElement('canvas'); c.width=im.naturalWidth; c.height=im.naturalHeight; const x=c.getContext('2d'); x.drawImage(im,0,0);
    const d=x.getImageData(0,0,c.width,c.height), p=d.data, a=(+t.h||0)*Math.PI/180, co=Math.cos(a), si=Math.sin(a), v=t.s??1, b=t.b??1;
    const H=[.213+co*.787-si*.213,.715-co*.715-si*.715,.072-co*.072+si*.928,.213-co*.213+si*.143,.715+co*.285+si*.140,.072-co*.072-si*.283,.213-co*.213-si*.787,.715-co*.715+si*.715,.072+co*.928+si*.072];
    const S=[.213+.787*v,.715-.715*v,.072-.072*v,.213-.213*v,.715+.285*v,.072-.072*v,.213-.213*v,.715-.715*v,.072+.928*v], M=[];
    for(let r=0;r<3;r++) for(let k=0;k<3;k++) M[r*3+k]=b*(S[r*3]*H[k]+S[r*3+1]*H[3+k]+S[r*3+2]*H[6+k]);
    for(let i=0;i<p.length;i+=4){ if(!p[i+3]) continue; const R=p[i],G=p[i+1],B=p[i+2]; p[i]=M[0]*R+M[1]*G+M[2]*B; p[i+1]=M[3]*R+M[4]*G+M[5]*B; p[i+2]=M[6]*R+M[7]*G+M[8]*B; }
    x.putImageData(d,0,0); this.tints[key]=c; return c; },
  ACTS:[['stand','stand'],['walk','walk'],['run','run'],['cast','magic'],['strike1',0],['strike2',1],['hurt','hurt'],['die','die'],['sit','sit'],['jump','jump']],
  // bake a look into one sheet: a row per action, a column per frame
  async bake(L){ await this.init(); const g=L.g==='f'?'f':'m', R=this.rows(L), parts=Object.keys(this.GROUP);
    const PJ=Object.fromEntries(await Promise.all(parts.map(async p=>[p,await this.part(g,p)])));
    const rowsOut=[], need=new Set();
    for(const [name,a0] of this.ACTS){ const act=typeof a0==='number'?R.atk[a0]:a0, col=this.colOf(R.cls,act);
      const files={}; for(const p of parts){ const fn=this.fileOf(PJ[p],R[p],R.cls,act); if(fn){ files[p]=fn; need.add(p+'|'+this.baseOf(fn)); } }
      if(!files.body) continue; rowsOut.push({name,act,col,files}); }
    const IM={}; await Promise.all([...need].map(async k=>{ const [p,b]=k.split('|'); try{ IM[k]=await this.pic(g,p,b); }catch(e){} }));
    const fr=(p,fn,k)=>{ const s=PJ[p].sheets[this.baseOf(fn)]; const m=s&&s[fn]; if(!m||!m.f.length) return null; return m.f[k%m.f.length]; };
    let x1=1e9,y1=1e9,x2=-1e9,y2=-1e9, foot=0;
    for(const r of rowsOut){ const bm=PJ.body.sheets[this.baseOf(r.files.body)][r.files.body]; r.n=bm.f.length;
      for(let k=0;k<r.n;k++) for(const p in r.files){ const f=fr(p,r.files[p],k); if(!f) continue; x1=Math.min(x1,f[4]); y1=Math.min(y1,f[5]); x2=Math.max(x2,f[4]+f[2]); y2=Math.max(y2,f[5]+f[3]); if(r.name==='stand'&&p==='body') foot=Math.max(foot,f[5]+f[3]); } }
    if(!rowsOut.length) throw new Error('This look has no pictures');
    const pad=(L.glow&&+L.glow.a)?10:2, fw=x2-x1+2*pad, fh=y2-y1+2*pad, cols=Math.max(...rowsOut.map(r=>r.n));
    const cv=document.createElement('canvas'); cv.width=fw*cols; cv.height=fh*rowsOut.length; const c2=cv.getContext('2d');
    const tmp=document.createElement('canvas'); tmp.width=fw; tmp.height=fh; const t2=tmp.getContext('2d'); const ord=this.order[g];
    const tintOf=p=>{ const T=L.tint||{}; return T[this.GROUP[p]]||(this.GROUP[p]==='head'?T.clothes:null); };
    rowsOut.forEach((r,ri)=>{ const O=(ord[r.col]||ord.FreeStand1||[5,0,1,6,7,8,9]).map(i=>this.PID[i]).filter(Boolean);
      for(let k=0;k<r.n;k++){ t2.clearRect(0,0,fw,fh);
        for(const p of O){ const fn=r.files[p]; if(!fn) continue; const im=IM[p+'|'+this.baseOf(fn)], f=fr(p,fn,k); if(!im||!f) continue;
          t2.drawImage(this.tint(im,tintOf(p)),f[0],f[1],f[2],f[3],f[4]-x1+pad,f[5]-y1+pad,f[2],f[3]); }
        c2.save(); c2.globalAlpha=Math.max(0.2,Math.min(1,L.alpha??1));
        if(L.glow&&+L.glow.a){ c2.shadowColor=hexA(L.glow.c||'#ffffff',Math.min(1,+L.glow.a)); c2.shadowBlur=9; }
        c2.drawImage(tmp,k*fw,ri*fh); c2.restore(); } });
    const acts={}; rowsOut.forEach((r,i)=>acts[r.name]={n:r.n,row:i,col:r.col});
    cv.complete=true; cv.naturalWidth=cv.width;
    return {cv,fw,fh,ax:160-x1+pad,ay:(foot||y2)-y1+pad-3,acts,ht:Math.round((foot||y2)-y1-4),hw:Math.round(x2-x1),forced:R.forced,cls:R.cls,atk:R.atk}; },
  sigOf(L){ return JSON.stringify([L.g,L.outfit,L.helm,L.weapon,L.tint,L.glow,L.alpha]); },
  // put a look in CASTERS (drawn as soon as its sheet is baked)
  register(id,L){ const s=this.sigOf(L), C=CASTERS[id]||(CASTERS[id]={id,hero:1,fw:1,fh:1,ax:0,ay:0,acts:{stand:{n:1,row:0}},ht:80,hw:60});
    Object.assign(C,{name:L.name||id,g:L.g==='f'?'F':'M',race:L.race||'',sect:L.sect||''});
    if(this.sig[id]===s) return; this.sig[id]=s; this.look=this.look||{}; this.look[id]=L; this.cv[id]=undefined; this.cv[id+'#']=null; },
  // a look's sheet is baked the first time something draws it
  start(id){ const L=(this.look||{})[id]; if(!L||this.cv[id+'#']) return; const my=Symbol(), C=CASTERS[id]; this.cv[id+'#']=my;
    this.bake(L).then(b=>{ if(this.cv[id+'#']!==my) return; Object.assign(C,{fw:b.fw,fh:b.fh,ax:b.ax,ay:b.ay,acts:b.acts,ht:b.ht,hw:b.hw,forced:b.forced,cls:b.cls,atk:b.atk}); this.cv[id]=b.cv; if(typeof HEROES!=='undefined') HEROES.drawn(id); })
      .catch(e=>{ console.warn('hero look',id,e); this.cv[id]=null; }); },
  img(id){ if(!this.cv[id]&&this.cv[id]!==null) this.start(id); return this.cv[id]||{complete:false,naturalWidth:0}; },
  // saved looks (database) or the built-in starting set; keep CASTERS and the builder's Caster menu in step
  sync(){ const list=this.fromDb?this.saved:HERO_DEF;
    for(const id of Object.keys(CASTERS)) if(CASTERS[id].hero&&id!=='__hero_edit'&&!list[id]){ delete CASTERS[id]; delete this.sig[id]; delete this.cv[id]; }
    for(const [id,L] of Object.entries(list)) this.register(id,L);
    const sel=$('#caster'); if(sel&&D){ const v=sel.value||curCaster;
      sel.innerHTML='<option value="">Stick figure</option><optgroup label="Casters">'+(D.casters||[]).map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')+'</optgroup><optgroup label="Hero looks (Heroes page)">'+Object.entries(list).sort().map(([id,L])=>`<option value="${id}">${esc(L.name||id)}</option>`).join('')+'</optgroup>';
      sel.value=CASTERS[v]?v:''; } },
  list(){ return this.fromDb?this.saved:HERO_DEF; },
};
const hexA=(h,a)=>{ const m=/^#?([0-9a-f]{6})$/i.exec(h||''); const n=m?parseInt(m[1],16):0xffffff; return `rgba(${n>>16},${(n>>8)&255},${n&255},${a})`; };
// a random look for a hero of this race: looks tagged with the race first
function lookFor(race,looks,rnd){ const pref=looks.filter(id=>CASTERS[id]&&CASTERS[id].race===race), L=pref.length?pref:looks; return L.length?L[rnd()%L.length]:''; }
const PROPOSED_RACES={long:'Long tộc 龍族 (Dragonkin)',phuong:'Phượng tộc 鳳族 (Phoenix)',khoiloi:'Khôi Lỗi tộc 傀儡族 (Puppet)',duoclinh:'Dược Linh 藥靈 (Herbal wisp)',ma:'Ma tộc 魔族 (Demon)',huyet:'Huyết tộc 血族 (Blood)'};
// why each race wears what it wears: the gear says how it fights
const RACE_GUIDE={
  nhan:'Balanced: the classic wandering swordsman. Mid-tier swordsman robe, a sword (thrust then cut), no colour change.',
  thu:'Most HP, hardest crits, shortest reach: a brute up close. Iron armour and helmet, bare fists or gauntlets (punches), earthy brown tint.',
  tien:'Fastest, high crit, fragile, long reach: light and elegant. The flowing Lưu Tiên dress and phoenix hairpin, a sword, a bright tint and a pale glow.',
  linh:'Long-range nuker, least HP: a spellcaster who never closes in. High Taoist robe, empty hands (casts with palms), cold violet tint, a little see-through, violet glow.',
  long:'More HP and resist, slow to level: a guardian. Gold sect armour (Thiên Vương costume), a great blade, warm gold glow.',
  phuong:'Revives once, fastest mover, weak to ranged: a fire dancer. Silk robe in crimson and orange, a light blade, a fire glow.',
  khoiloi:'Ignores resist, slow cooldowns and attacks: a clockwork fighter. Plain iron armour and helmet drained of colour, gauntlets, no glow.',
  duoclinh:'Healer (U Linh stats, stronger heals): a herbal nun. Nun robe, empty hands, green tint and green glow, slightly ethereal.',
  ma:'Very hard crits, low HP and resist: a glass cannon. Night-assassin garb and hair knot, a blade, dark red tint and red glow.',
  huyet:'Heals from the damage it deals: a blood duelist. Silk robe darkened to crimson, a sword, a deep red glow.'};
// the starting looks: one for each sect (its signature costume and a weapon this game build can animate), two long/dual
// examples on the base outfit, and one suggestion for each race
const HERO_DEF={
  H01:{name:'Thiếu Lâm · Tứ Không đao',g:'m',sect:'shaolin',outfit:{k:'sect',id:'shaolin'},helm:{k:'match'},weapon:{k:'blade',t:2},note:'Sect costume. Fist route (Mộng Long): pick Unarmed. Staff route (Phục Ma): see H11.'},
  H02:{name:'Thiên Vương · Ngự Long đao',g:'m',sect:'tianwang',outfit:{k:'sect',id:'tianwang'},helm:{k:'match'},weapon:{k:'blade',t:4},note:'Hammer (Hám Thiên) and spear (Kế Nghiệp) routes need the base outfit in this build.'},
  H03:{name:'Nga My · Vô Gian kiếm',g:'f',sect:'emei',outfit:{k:'sect',id:'emei'},helm:{k:'match'},weapon:{k:'sword',t:3},note:'Palm route (Vô Ma): pick Unarmed.'},
  H04:{name:'Thúy Yên · Tê Hoàng đao',g:'f',sect:'cuiyan',outfit:{k:'series',s:6,t:2},helm:{k:'match'},weapon:{k:'blade',t:2},note:'Dress series (La quần). Dual-blade route (Bích Hải): see H12.'},
  H05:{name:'Ngũ Độc · Minh Ảo đao',g:'m',sect:'wudu',outfit:{k:'sect',id:'wudu'},helm:{k:'match'},weapon:{k:'blade',t:1},note:'Palm (U Lung) and curse (Chú Phược) routes: Unarmed.'},
  H06:{name:'Đường Môn · ám khí',g:'m',sect:'tangmen',outfit:{k:'series',s:2,t:1},helm:{k:'match'},weapon:{k:'dart',t:0},note:'Throws darts, knives and sleeve arrows: all share the dart-throw pose.'},
  H07:{name:'Cái Bang · Đồng Cừu chưởng',g:'m',sect:'gaibang',outfit:{k:'sect',id:'gaibang'},helm:{k:'match'},weapon:{k:'none',t:0},note:'Staff route (Địch Khái): staff on the base outfit.'},
  H08:{name:'Thiên Nhẫn · Ma Hoàng đao',g:'m',sect:'tianren',outfit:{k:'sect',id:'tianren'},helm:{k:'match'},weapon:{k:'blade',t:3},note:'Spear route (Ma Sát): spear on the base outfit.'},
  H09:{name:'Võ Đang · kiếm',g:'m',sect:'wudang',outfit:{k:'sect',id:'wudang'},helm:{k:'match'},weapon:{k:'sword',t:4},note:'Both routes use swords.'},
  H10:{name:'Côn Lôn · Sương Tinh đao',g:'m',sect:'kunlun',outfit:{k:'series',s:3,t:2},helm:{k:'match'},weapon:{k:'blade',t:4},note:'Swordsman robe (Hàn Sương bào) so it differs from Võ Đang, which shares the costume.'},
  H11:{name:'Thiếu Lâm · Phục Ma côn',g:'m',sect:'shaolin',outfit:{k:'base'},helm:{k:'match'},weapon:{k:'staff',t:2},note:'Long weapons only animate on the base outfit (a novice monk robe).'},
  H12:{name:'Thúy Yên · Bích Hải song đao',g:'f',sect:'cuiyan',outfit:{k:'base'},helm:{k:'match'},weapon:{k:'dual',t:2},note:'Dual weapons only animate on the base outfit.'},
  H21:{name:'Nhân tộc · hiệp khách',g:'m',race:'nhan',outfit:{k:'series',s:3,t:1},helm:{k:'match'},weapon:{k:'sword',t:1}},
  H22:{name:'Thú tộc · đấu sĩ',g:'m',race:'thu',outfit:{k:'series',s:4,t:2},helm:{k:'series',s:4,t:1},weapon:{k:'none',t:0},tint:{clothes:{h:-20,s:0.8,b:0.8}}},
  H23:{name:'Tiên tộc · tiên nữ',g:'f',race:'tien',outfit:{k:'series',s:6,t:2},helm:{k:'match'},weapon:{k:'sword',t:2},tint:{clothes:{h:0,s:0.8,b:1.12}},glow:{c:'#cfeeff',a:0.55}},
  H24:{name:'U Linh tộc · pháp sư',g:'m',race:'linh',outfit:{k:'series',s:1,t:2},helm:{k:'match'},weapon:{k:'none',t:0},tint:{clothes:{h:230,s:0.6,b:0.9}},glow:{c:'#9b7bff',a:0.7},alpha:0.88},
  H25:{name:'Long tộc · hộ vệ',g:'m',race:'long',outfit:{k:'sect',id:'tianwang'},helm:{k:'match'},weapon:{k:'blade',t:3},tint:{clothes:{h:0,s:1.25,b:1.05}},glow:{c:'#ffc83d',a:0.6}},
  H26:{name:'Phượng tộc · hỏa vũ',g:'f',race:'phuong',outfit:{k:'series',s:3,t:2},helm:{k:'series',s:6,t:2},weapon:{k:'blade',t:1},tint:{clothes:{h:-35,s:1.4,b:1}},glow:{c:'#ff7a1a',a:0.75}},
  H27:{name:'Khôi Lỗi tộc · cơ quan',g:'m',race:'khoiloi',outfit:{k:'series',s:4,t:0},helm:{k:'match'},weapon:{k:'none',t:0},tint:{clothes:{h:0,s:0.2,b:0.9},head:{h:0,s:0.35,b:0.85}}},
  H28:{name:'Dược Linh · y ni',g:'f',race:'duoclinh',outfit:{k:'series',s:0,t:1},helm:{k:'match'},weapon:{k:'none',t:0},tint:{clothes:{h:85,s:0.9,b:1.05}},glow:{c:'#6dff9e',a:0.6},alpha:0.92},
  H29:{name:'Ma tộc · sát thủ',g:'m',race:'ma',outfit:{k:'series',s:2,t:2},helm:{k:'match'},weapon:{k:'blade',t:3},tint:{clothes:{h:-30,s:1.3,b:0.72},weapon:{h:-40,s:1.4,b:0.9}},glow:{c:'#ff2a2a',a:0.55}},
  H30:{name:'Huyết tộc · huyết kiếm',g:'f',race:'huyet',outfit:{k:'series',s:3,t:1},helm:{k:'match'},weapon:{k:'sword',t:3},tint:{clothes:{h:-25,s:1.35,b:0.7},weapon:{h:-20,s:1.6,b:0.85}},glow:{c:'#b3001b',a:0.7}}};
function saveHeroLooks(list){ return writeDoc('config/heroes',{at:Date.now(),note:'Hero looks: armor, helmet, weapon, colour (Heroes page)',list}); }

// the Heroes page: a card per saved look and an editor with a live preview
const HEROES={ cur:null, edit:null, act:'stand', vis:new Set(), del:null, dirty:false,
  io:new IntersectionObserver(es=>es.forEach(en=>{ if(en.isIntersecting) HEROES.vis.add(en.target); else HEROES.vis.delete(en.target); }),{rootMargin:'100px'}),
  races(){ return Object.assign({},Object.fromEntries(Object.entries(RACES).map(([k,R])=>[k,R.name+' ('+R.en+')'])),Object.fromEntries(Object.entries(PROPOSED_RACES).map(([k,v])=>[k,v+' · proposed']))); },
  render(){ const g=$('#hgrid'); if(!g) return; HLOOK.init().then(()=>{ this.renderNow(); }).catch(e=>pageError(e,'Heroes')); },
  renderNow(){ const hr=$('#hrace'); if(hr&&hr.options.length<2) hr.innerHTML+='<optgroup label="Race">'+Object.entries(this.races()).map(([k,n])=>`<option value="${k}">${esc(n)}</option>`).join('')+'</optgroup><optgroup label="Sect">'+Object.entries(HLOOK.meta.sects).map(([k,x])=>`<option value="${k}">${esc(x.name)}</option>`).join('')+'</optgroup>';
    const g=$('#hgrid'), list=HLOOK.list(), q=($('#hq').value||'').trim().toLowerCase(), rf=$('#hrace').value;
    const all=Object.entries(list).sort().filter(([id,L])=>(!rf||L.race===rf||L.sect===rf)&&(!q||(id+' '+(L.name||'')+' '+(L.note||'')).toLowerCase().includes(q)));
    $('#hn').textContent=all.length+' look'+(all.length===1?'':'s')+(HLOOK.fromDb?'':' · starting set, not saved yet');
    if(this.showCur&&this.cur){ const i=all.findIndex(x=>x[0]===this.cur); if(i>=0) PAGER.pages.heroes=Math.floor(i/PAGER.per('heroes')); this.showCur=false; }
    const page=PAGER.slice('heroes',all); PAGER.draw('heroes',all.length,['hPager']);
    const R=this.races(), S=HLOOK.meta.sects;
    g.innerHTML=page.map(([id,L])=>`<div class="card" data-hcard="${esc(id)}" style="border:1px solid ${this.cur===id?'var(--accent,#d9b25b)':'rgba(255,255,255,.14)'};border-radius:12px;padding:8px;background:rgba(255,255,255,.03);cursor:pointer;display:flex;gap:8px">
      <canvas width="96" height="110" data-hthumb="${esc(id)}" style="background:rgba(0,0,0,.25);border-radius:8px;flex:none"></canvas>
      <div style="min-width:0"><b>${esc(id)}</b> ${esc(L.name||'')}<br><span class="status">${L.g==='f'?'Female':'Male'} · ${esc((HLOOK.WEAP[(L.weapon||{}).k]||HLOOK.WEAP.none).n)}</span>
      ${L.race?`<br><span class="status">Race: ${esc(R[L.race]||L.race)}</span>`:''}${L.sect?`<br><span class="status">Sect: ${esc((S[L.sect]||{}).name||L.sect)}</span>`:''}</div></div>`).join('')||'<p class="hint">No looks match.</p>';
    this.io.disconnect(); this.vis.clear(); g.querySelectorAll('canvas[data-hthumb]').forEach(c=>this.io.observe(c));
    if(!this.edit){ const first=all[0]; if(first) this.open(first[0]); else this.newLook(); } else this.editor(); },
  open(id){ const L=HLOOK.list()[id]; if(!L) return; this.cur=id; this.edit=clone(L); this.dirty=false; this.del=null; this.msg=''; this.editor(); this.preview(); $$hc(); },
  newLook(){ this.cur=null; this.edit={name:'New hero',g:'m',outfit:{k:'series',s:3,t:0},helm:{k:'match'},weapon:{k:'sword',t:0}}; this.dirty=true; this.editor(); this.preview(); $$hc(); },
  outfitOpts(sel,withMatch){ const M=HLOOK.meta, g=this.edit.g==='f'?'f':'m', v=sel||'';
    const o=(val,lab)=>`<option value="${val}" ${val===v?'selected':''}>${esc(lab)}</option>`;
    let h=withMatch?o('match','Match the outfit'):'';
    h+='<optgroup label="Armour series (looks by item level 1-4 / 5-7 / 8-10)">'+M.series[g].map((S,s)=>[0,1,2].map(t=>o(`series:${s}:${t}`,`${S.name} · ${t+1} — ${(withMatch?S.helm:S.armor)[t].filter(Boolean).slice(-2).join(', ')}`)).join('')).join('')+'</optgroup>';
    h+='<optgroup label="Sect costumes">'+Object.entries(M.sectCostume).map(([k,c])=>o('sect:'+k,c.name)).join('')+'</optgroup>';
    return h+o('base','Base outfit (needed for spear, staff, dual)'); },
  enc(x){ return !x||x.k==='match'?'match':x.k==='series'?`series:${x.s}:${x.t}`:x.k==='sect'?'sect:'+x.id:'base'; },
  dec(v){ if(v==='match') return {k:'match'}; if(v==='base') return {k:'base'}; const p=v.split(':'); return p[0]==='series'?{k:'series',s:+p[1],t:+p[2]}:{k:'sect',id:p[1]}; },
  editor(){ const E=this.edit, box=$('#hedit'); if(!E||!box||!HLOOK.meta) return; const R=this.races(), S=HLOOK.meta.sects, w=HLOOK.WEAP[(E.weapon||{}).k]||HLOOK.WEAP.none, T=E.tint||{};
    const rng=(grp,k,mn,mx,st,def,lab)=>`<label>${lab}<input type="range" min="${mn}" max="${mx}" step="${st}" data-ht="${grp}.${k}" value="${(T[grp]||{})[k]??def}"><span class="status">${(T[grp]||{})[k]??def}</span></label>`;
    const forced=HLOOK.rows(E).forced, guide=E.race&&RACE_GUIDE[E.race];
    box.innerHTML=`<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start">
      <div style="flex:none"><canvas id="hPrev" width="300" height="270" style="background:radial-gradient(ellipse at 50% 85%,#3b4a35,#1c2119);border-radius:12px;display:block"></canvas>
        <div class="row" style="gap:4px;flex-wrap:wrap;margin-top:6px">${['stand','walk','run','strike1','strike2','cast','hurt','die','sit','jump'].map(a=>`<button class="btn sm${this.act===a?' primary':''}" data-hact="${a}">${{stand:'Stand',walk:'Walk',run:'Run',cast:'Cast',strike1:'Attack 1',strike2:'Attack 2',hurt:'Hit',die:'Die',sit:'Sit',jump:'Jump'}[a]}</button>`).join('')}</div>
        <p class="hint" style="max-width:300px;margin:6px 0 0">Attacks: ${esc(HLOOK.ATKN[w.atk[0]])} then ${esc(HLOOK.ATKN[w.atk[1]])} · ${esc(HLOOK.meta.classes[w.cls].name)}</p></div>
      <div style="flex:1;min-width:300px"><div class="params">
        <label style="grid-column:span 2">Name<input data-hk="name" value="${esc(E.name||'')}"></label>
        <label>Gender<select data-hk="g"><option value="m" ${E.g!=='f'?'selected':''}>Male</option><option value="f" ${E.g==='f'?'selected':''}>Female</option></select></label>
        <label>Race (Arena picks race looks first)<select data-hk="race"><option value="">Any</option>${Object.entries(R).map(([k,n])=>`<option value="${k}" ${E.race===k?'selected':''}>${esc(n)}</option>`).join('')}</select></label>
        <label>Sect<select data-hk="sect"><option value="">None</option>${Object.entries(S).map(([k,s])=>`<option value="${k}" ${E.sect===k?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label style="grid-column:1/-1">Outfit (armour)<select data-hk="outfit">${this.outfitOpts(this.enc(E.outfit))}</select></label>
        <label style="grid-column:1/-1">Helmet / hair<select data-hk="helm">${this.outfitOpts(this.enc(E.helm),true)}</select></label>
        <label style="grid-column:span 2">Weapon<select data-hk="wk">${Object.entries(HLOOK.WEAP).map(([k,x])=>`<option value="${k}" ${(E.weapon||{}).k===k?'selected':''}>${esc(x.n)}</option>`).join('')}</select></label>
        <label style="grid-column:span 2">Weapon look<select data-hk="wt">${w.rows.map((r,i)=>`<option value="${i}" ${(+(E.weapon||{}).t||0)===i?'selected':''}>${i+1}${HLOOK.meta.weapons[(E.weapon||{}).k||'none']&&Array.isArray(HLOOK.meta.weapons[(E.weapon||{}).k||'none'].items)&&HLOOK.meta.weapons[(E.weapon||{}).k].items[i]?' — '+esc(HLOOK.meta.weapons[(E.weapon||{}).k].items[i].filter(Boolean).slice(-1)[0]||''):''}</option>`).join('')}</select></label>
      </div>
      ${forced?'<p class="hint" style="color:#f0b860">* Spear, staff and dual weapons only have animations for the base outfit in this game build, so this hero wears it.</p>':''}
      <details ${E.tint||E.glow||E.alpha?'open':''}><summary>Colour and aura</summary><div class="params">
        ${rng('clothes','h',-180,180,5,0,'Clothes hue')}${rng('clothes','s',0,2,0.05,1,'Clothes saturation')}${rng('clothes','b',0.4,1.6,0.02,1,'Clothes brightness')}
        ${rng('head','h',-180,180,5,0,'Head hue')}${rng('head','s',0,2,0.05,1,'Head saturation')}${rng('head','b',0.4,1.6,0.02,1,'Head brightness')}
        ${rng('weapon','h',-180,180,5,0,'Weapon hue')}${rng('weapon','s',0,2,0.05,1,'Weapon saturation')}${rng('weapon','b',0.4,1.6,0.02,1,'Weapon brightness')}
        <label>Glow colour<input type="color" data-hk="glowc" value="${esc((E.glow||{}).c||'#ffffff')}"></label>
        <label>Glow strength<input type="range" min="0" max="1" step="0.05" data-hk="glowa" value="${(E.glow||{}).a||0}"><span class="status">${(E.glow||{}).a||0}</span></label>
        <label>Opacity<input type="range" min="0.3" max="1" step="0.02" data-hk="alpha" value="${E.alpha??1}"><span class="status">${E.alpha??1}</span></label>
      </div><button class="btn sm" data-hx="notint">Reset colours</button></details>
      <label style="display:block;margin-top:6px">Note<textarea data-hk="note" rows="2" style="width:100%">${esc(E.note||'')}</textarea></label>
      ${guide?`<p class="hint"><b>${esc(R[E.race])}:</b> ${esc(guide)} <button class="btn sm" data-hx="race">Use this race's look</button></p>`:''}
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px"><button class="btn primary" data-hx="save">${this.cur?'Save':'Save new look'}</button>${this.cur?'<button class="btn" data-hx="saveas">Save as new…</button>':''}
        <button class="btn" data-hx="use">Use as Skill builder caster</button>${this.cur?`<button class="btn" data-hx="del">${this.del===this.cur?'Click again to delete':'Delete'}</button>`:''}
        <span class="status" id="hmsg">${esc(this.msg||(this.dirty?'Not saved':''))}</span></div>
      ${this.asNew?`<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center"><label style="flex:1;min-width:240px">Name of the new look<input id="hNewName" value="${esc(this.asNew)}"></label>
        <button class="btn primary" data-hx="saveasok">Save new look</button><button class="btn" data-hx="saveascancel">Cancel</button></div>`:''}</div></div></div>`; },
  set(k,v){ const E=this.edit; if(k==='g'){ E.g=v; } else if(k==='outfit'||k==='helm') E[k]=this.dec(v); else if(k==='wk'){ E.weapon={k:v,t:0}; } else if(k==='wt'){ E.weapon=Object.assign({},E.weapon,{t:+v}); }
    else if(k==='glowc'||k==='glowa'){ E.glow=Object.assign({c:'#ffffff',a:0},E.glow,k==='glowc'?{c:v}:{a:+v}); if(!E.glow.a) delete E.glow; } else if(k==='alpha'){ E.alpha=+v; if(E.alpha>=1) delete E.alpha; }
    else if(k.includes('.')){ const [gp,kk]=k.split('.'); E.tint=E.tint||{}; E.tint[gp]=Object.assign({},E.tint[gp],{[kk]:+v}); }
    else { E[k]=v; if(!v&&(k==='race'||k==='sect'||k==='note')) delete E[k]; }
    this.dirty=true; this.msg=''; },
  preview(){ clearTimeout(this.pT); this.pT=setTimeout(()=>{ const E=this.edit; if(!E) return; HLOOK.register('__hero_edit',Object.assign({},E,{name:'(editing)'})); },120); },
  drawn(id){ if(id==='__hero_edit'&&this.edit){ const m=$('#hmsg'); } },
  // draw one frame of a look's sheet on a canvas
  draw(ctx,id,act,now,W,H,sc){ const c=CASTERS[id], im=HLOOK.img(id); ctx.clearRect(0,0,W,H); if(!c||!im.complete) { ctx.fillStyle='rgba(255,255,255,.4)'; ctx.font='12px system-ui'; ctx.fillText('…',W/2-4,H/2); return; }
    const A=c.acts[act]||c.acts.stand; if(!A) return; const ms=act==='run'?60:act==='stand'||act==='sit'?95:act==='walk'?85:75; let k=Math.floor(now/ms);
    k=act==='die'||act==='sit'?Math.min(A.n-1,k%(A.n+12)):k%A.n;
    ctx.save(); ctx.fillStyle='rgba(0,0,0,.4)'; ctx.beginPath(); ctx.ellipse(W/2,H-16,26*sc,8*sc,0,0,7); ctx.fill();
    ctx.translate(W/2,H-16); ctx.scale(sc,sc); ctx.drawImage(im,k*c.fw,A.row*c.fh,c.fw,c.fh,-c.ax,-c.ay,c.fw,c.fh); ctx.restore(); },
  tick(now){ for(const c of this.vis) if(c.isConnected) this.draw(c.getContext('2d'),c.dataset.hthumb,'stand',now,c.width,c.height,0.8);
    const p=$('#hPrev'); if(p) this.draw(p.getContext('2d'),'__hero_edit',this.act,now,p.width,p.height,1.6); },
  async save(asNew,name){ const E=clone(this.edit); delete E.forced; if(name) E.name=name; this.asNew=''; let list=clone(HLOOK.list()); let id=asNew||!this.cur?null:this.cur;
    if(!id){ let n=1; while(list['H'+String(n).padStart(2,'0')]) n++; id='H'+String(n).padStart(2,'0'); }
    list[id]=E; try{ await saveHeroLooks(list); HLOOK.saved=list; HLOOK.fromDb=true; this.cur=id; this.edit=E; this.dirty=false; this.msg='Saved as '+id+' · '+(E.name||''); this.showCur=true; HLOOK.sync(); this.renderNow(); }
    catch(e){ $('#hmsg').textContent='Could not save: '+e.message; } },
  async remove(){ const list=clone(HLOOK.list()); delete list[this.cur]; try{ await saveHeroLooks(list); HLOOK.saved=list; HLOOK.fromDb=true; this.cur=null; this.edit=null; HLOOK.sync(); this.renderNow(); }catch(e){ $('#hmsg').textContent='Could not delete: '+e.message; } },
};
function $$hc(){ document.querySelectorAll('[data-hcard]').forEach(c=>c.style.borderColor=c.dataset.hcard===HEROES.cur?'var(--accent,#d9b25b)':'rgba(255,255,255,.14)'); }
$('#hgrid').addEventListener('click',e=>{ const c=e.target.closest('[data-hcard]'); if(!c) return; const id=c.dataset.hcard;
  if(HEROES.dirty&&HEROES.cur!==id&&HEROES.leave!==id){ HEROES.leave=id; HEROES.msg='Unsaved changes: click that card again to leave them, or Save first'; HEROES.editor(); return; } HEROES.leave=null; HEROES.asNew=''; HEROES.open(id); });
$('#hedit').addEventListener('keydown',e=>{ if(e.target.id==='hNewName'){ if(e.key==='Enter'){ e.preventDefault(); const n=e.target.value.trim(); if(n) HEROES.save(true,n); } else if(e.key==='Escape'){ HEROES.asNew=''; HEROES.editor(); } } });
$('#hedit').addEventListener('input',e=>{ const t=e.target, k=t.dataset.hk||t.dataset.ht; if(!k) return; HEROES.leave=null; HEROES.set(k,t.value); const s=t.nextElementSibling; if(t.type==='range'&&s) s.textContent=t.value;
  if(t.tagName==='SELECT'||t.type==='color') HEROES.editor(); else { const m=$('#hmsg'); if(m) m.textContent='Not saved'; } if(k!=='name'&&k!=='note') HEROES.preview(); });
$('#hedit').addEventListener('click',e=>{ const b=e.target.closest('button'); if(!b) return; if(b.dataset.hact){ HEROES.act=b.dataset.hact; HEROES.editor(); return; }
  const x=b.dataset.hx; if(x==='save') HEROES.save(false); else if(x==='saveas'){ HEROES.asNew=(HEROES.edit.name||'Hero')+' 2'; HEROES.editor(); const i=$('#hNewName'); if(i){ i.focus(); i.select(); } }
  else if(x==='saveasok'){ const n=(($('#hNewName')||{}).value||'').trim(); if(!n){ $('#hNewName').focus(); return; } HEROES.save(true,n); }
  else if(x==='saveascancel'){ HEROES.asNew=''; HEROES.editor(); }
  else if(x==='use'){ HLOOK.register('__hero_edit',HEROES.edit); const id=HEROES.cur&&!HEROES.dirty?HEROES.cur:'__hero_edit'; curCaster=id; try{ localStorage.setItem('ws_caster',id); }catch(err){} const s=$('#caster'); if(s) s.value=CASTERS[id]&&id!=='__hero_edit'?id:''; $('#hmsg').textContent=id==='__hero_edit'?'The Skill builder uses this unsaved look until you reload':'The Skill builder now uses '+id; }
  else if(x==='del'){ if(HEROES.del===HEROES.cur) HEROES.remove(); else { HEROES.del=HEROES.cur; HEROES.editor(); } }
  else if(x==='notint'){ delete HEROES.edit.tint; delete HEROES.edit.glow; delete HEROES.edit.alpha; HEROES.dirty=true; HEROES.editor(); HEROES.preview(); }
  else if(x==='race'){ const P=Object.values(HERO_DEF).find(L=>L.race===HEROES.edit.race); if(P){ const keep={name:HEROES.edit.name,note:HEROES.edit.note}; HEROES.edit=Object.assign(clone(P),keep.name?{name:keep.name}:{},keep.note?{note:keep.note}:{}); HEROES.dirty=true; HEROES.editor(); HEROES.preview(); } } });
$('#hNew').addEventListener('click',()=>{ if(HEROES.dirty&&HEROES.leave!=='+new'){ HEROES.leave='+new'; HEROES.msg='Unsaved changes: click + New look again to leave them, or Save first'; HEROES.editor(); return; } HEROES.leave=null; HEROES.asNew=''; HEROES.newLook(); });
$('#hq').addEventListener('input',()=>{ PAGER.reset('heroes'); HEROES.renderNow(); }); $('#hrace').addEventListener('change',()=>{ PAGER.reset('heroes'); HEROES.renderNow(); });
PAGER.on.heroes=()=>HEROES.renderNow();

// ---------- skill icons (ic/skill_icons2.webp + .json: 373 icons taken from the game's skill icons; the first 341 alone are in skill_icons.*, used when the new files are missing) ----------
// A skill keeps the chosen icon's id in skill.icon (e.g. "ic1a2b3c4d"). The picker filters by class (sect), element, colour and name.
const ICONS={data:null,by:{},cols:{red:'#e0533f',gold:'#e8b23a',yellow:'#f2e15a',green:'#5fd38a',cyan:'#4fd6e6',blue:'#5d8dff',purple:'#a77bff',pink:'#ff7fc8',white:'#d9d9d9',dark:'#555'},
  EL:{kim:'Kim',moc:'Mộc',thuy:'Thủy',hoa:'Hỏa',tho:'Thổ'},
  colOn:new Set(), cb:null, cur:'', sheet:'skill_icons.webp',
  async init(){ if(this.p) return this.p; this.p=fetch(ART+'ic/skill_icons2.json').then(r=>{ if(r.ok){ this.sheet='skill_icons2.webp'; return r.json(); } return fetch(ART+'ic/skill_icons.json').then(q=>q.json()); }).then(d=>{ document.documentElement.style.setProperty('--icons',`url(${ART}ic/${this.sheet})`); this.data=d; d.icons.forEach((o,i)=>{ o.n=i+1; this.by[o.id]=o; o.q=[o.name,o.id,...(o.skills||[]).map(s=>s.name),...(o.sects||[])].join(' ').toLowerCase(); }); this.fill(); }).catch(e=>{ console.warn('icons',e); }); return this.p; },
  html(id,s=36){ const o=id&&this.by[id], d=this.data; if(!o) return ''; const k=s/36;
    return `<span class="sic" style="width:${s}px;height:${s}px;background-size:${d.cols*36*k}px auto;background-position:${-o.x*k}px ${-o.y*k}px" title="${esc(this.label(o))}"></span>`; },
  label(o){ const sk=(o.skills||[]).slice(0,3).map(s=>s.name).join(', '); return (o.name||('Icon '+o.n))+(o.sects&&o.sects.length?' · '+o.sects.join(', '):'')+(sk?' · used by: '+sk+((o.nskills||0)>3?' …':''):''); },
  field(W){ return `<label>Icon<span class="row" data-iconbox style="gap:6px;align-items:center;flex-wrap:nowrap">${this.box(W)}</span></label>`; },
  box(W){ return (W.icon&&this.by[W.icon]?this.html(W.icon,36):`<span class="sic none" title="No icon">${W.icon&&!this.data?'…':''}</span>`)+`<button type="button" class="btn sm" data-iconpick="1">${W.icon?'Change…':'Choose…'}</button>`+(W.icon?`<button type="button" class="btn sm" data-iconclr="1">Remove</button>`:''); },
  fill(){ const d=this.data; if(!d) return;
    $('#ipSect').innerHTML='<option value="">All classes</option>'+d.sects.map(s=>`<option>${esc(s)}</option>`).join('')+'<option value="-">Not linked to a class</option>';
    $('#ipEl').innerHTML='<option value="">All elements</option>'+Object.entries(this.EL).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('');
    const cnt={}; d.icons.forEach(o=>cnt[o.colour]=(cnt[o.colour]||0)+1);
    $('#ipCol').innerHTML=d.colours.filter(c=>cnt[c]).map(c=>`<button type="button" class="chip" data-col="${c}" aria-pressed="false"><i style="background:${this.cols[c]||'#888'}"></i>${c} <small>${cnt[c]}</small></button>`).join(''); },
  list(){ const q=$('#ipQ').value.trim().toLowerCase(), s=$('#ipSect').value, e=$('#ipEl').value, any=$('#ipAny').checked;
    return this.data.icons.filter(o=>(!q||o.q.includes(q))&&(!s||(s==='-'?!o.sects.length:o.sects.includes(s)))&&(!e||o.elements.includes(e))
      &&(!this.colOn.size||(any?(o.colours||[]).concat(o.colour).some(c=>this.colOn.has(c)):this.colOn.has(o.colour)))); },
  draw(){ if(!this.data){ $('#ipGrid').innerHTML='<p class="status">Loading icons…</p>'; return; } const L=this.list();
    $('#ipCount').textContent=`${L.length} of ${this.data.count} icons`;
    $('#ipGrid').innerHTML=L.map(o=>`<button type="button" data-ic="${o.id}" aria-pressed="${o.id===this.cur}" title="${esc(this.label(o))}">${this.html(o.id,36)}</button>`).join('')||'<p class="status">No icon matches these filters.</p>';
    this.info(this.by[this.cur]); },
  info(o){ $('#ipInfo').innerHTML=o?`${this.html(o.id,48)}<span><b>${esc(o.name||('Icon '+o.n))}</b> <code class="kid">${o.id}</code><br><small>${o.sects.length?esc(o.sects.join(', ')):'Not linked to a class'}${o.elements.length?' · '+o.elements.map(x=>this.EL[x]).join(', '):''} · colour ${o.colour}${(o.skills||[]).length?'<br>Game skills with this icon: '+esc(o.skills.slice(0,6).map(s=>s.name).join(', '))+(o.nskills>6?' …':''):''}</small></span>`:'<small class="hint">Point at an icon to see where the game uses it.</small>'; },
  open(cur,cb){ this.cur=cur||''; this.cb=cb; this.init().then(()=>this.draw()); this.draw(); $('#ipick').showModal(); }
};
$('#ipick').addEventListener('click',e=>{ const b=e.target.closest('button[data-ic]'); if(b){ const cb=ICONS.cb; $('#ipick').close(); if(cb) cb(b.dataset.ic); return; }
  const c=e.target.closest('button[data-col]'); if(c){ const k=c.dataset.col; ICONS.colOn.has(k)?ICONS.colOn.delete(k):ICONS.colOn.add(k); c.setAttribute('aria-pressed',ICONS.colOn.has(k)); ICONS.draw(); return; }
  if(e.target.closest('#ipClear')){ const cb=ICONS.cb; $('#ipick').close(); if(cb) cb(''); return; }
  if(e.target.closest('#ipReset')){ ICONS.colOn.clear(); $('#ipQ').value=''; $('#ipSect').value=''; $('#ipEl').value=''; $('#ipCol').querySelectorAll('[data-col]').forEach(x=>x.setAttribute('aria-pressed','false')); ICONS.draw(); } });
$('#ipGrid').addEventListener('pointerover',e=>{ const b=e.target.closest('button[data-ic]'); if(b) ICONS.info(ICONS.by[b.dataset.ic]); });
['#ipSect','#ipEl','#ipAny'].forEach(x=>$(x).addEventListener('change',()=>ICONS.draw())); $('#ipQ').addEventListener('input',()=>{ clearTimeout(ICONS.t); ICONS.t=setTimeout(()=>ICONS.draw(),150); });
$('#skForm').addEventListener('click',e=>{ if(!W) return; const pick=e.target.closest('[data-iconpick]'), clr=e.target.closest('[data-iconclr]'); if(!pick&&!clr) return;
  const set=id=>{ if((W.icon||'')===id) return; pushUndo(); if(id) W.icon=id; else delete W.icon; setDirty(true); const bx=$('#skForm [data-iconbox]'); if(bx) bx.innerHTML=ICONS.box(W); };
  if(clr) set(''); else ICONS.open(W.icon,set); });
ICONS.init().then(()=>{ try{ renderSkillList(); const bx=$('#skForm [data-iconbox]'); if(bx&&W) bx.innerHTML=ICONS.box(W); if(view==='catalog') renderCatalog(); }catch(e){} });

// ---------- the Allies & NPCs page ----------
function nextPresetId(){ let n=0; for(const k in ALLY_PRESETS){ const m=/^A(\d+)$/.exec(k); if(m) n=Math.max(n,+m[1]); } return 'A'+String(n+1).padStart(2,'0'); }
function savePresets(){ return writeDoc('config/allies',{at:Date.now(),note:'Beast and NPC presets for + Add beast',list:ALLY_PRESETS,...(ALLY_DOC.pack||PACK_ALLIES.length?{pack:1}:{})}); }
const UNITS={ edits:{}, vis:new Set(),
  // only cards on screen are animated, and a card's picture sheet loads when it scrolls into view
  io:new IntersectionObserver(es=>es.forEach(en=>{ const c=en.target; if(en.isIntersecting){ UNITS.vis.add(c); const id=String(c.dataset.thumb||'').slice(5); if(AT[id]) img(id); } else UNITS.vis.delete(c); }),{rootMargin:'150px'}), say(t){ const m=$('#un'); if(m){ m.textContent=t; clearTimeout(this.sT); this.sT=setTimeout(()=>this.render(),2500); } },
  render(){ const g=$('#ugrid'); if(!g) return; const q=($('#uq').value||'').trim().toLowerCase(), kd=$('#ukind').value;
    let list=allyList().filter(U=>(!kd||lookGroup(Object.assign(beastCfg(U),this.edits[U.id]||{}).p)===kd)&&(!q||(U.id+' '+(U.name||'')+' '+(U.desc||'')+' '+unitLine(U)).toLowerCase().includes(q)));
    $('#un').textContent=list.length+' all'+(list.length===1?'y':'ies'); const all=list; list=PAGER.slice('units',all); PAGER.draw('units',all.length,['uPager','uPager2']);
    const users=this.usedBy();
    g.innerHTML=list.length?list.map(U=>this.card(U,users[U.id]||[])).join(''):'<p class="hint">No presets yet. Press + New preset.</p>';
    this.io.disconnect(); this.vis.clear(); g.querySelectorAll('canvas[data-thumb]').forEach(c=>this.io.observe(c)); },
  usedBy(){ const m={}; const walk=(Ls,k,t)=>{ for(const L of Ls||[]){ const f=L&&(L.ally&&L.ally.from||L.beastId); if(f){ (m[f]=m[f]||new Set()).add(k.id+' T'+(t+1)); } if(L&&L.kids) walk(L.kids,k,t); if(L&&L.then) walk(L.then,k,t); if(L&&L.hit) walk(L.hit,k,t); } };
    for(const k of Object.values(SKILLS)) (k.tiers||[]).forEach((Ls,t)=>walk(Ls,k,t)); const o={}; for(const id in m) o[id]=[...m[id]]; return o; },
  card(U,used){ const B=Object.assign(beastCfg(U),this.edits[U.id]||{}), ed=!!this.edits[U.id]||this.edits['n:'+U.id]!==undefined||this.edits['d:'+U.id]!==undefined||this.edits['e:'+U.id]!==undefined;
    const num=(k,l,mn,mx,st)=>`<label>${l}<input type="number" min="${mn}" max="${mx}" step="${st}" data-u="${esc(U.id)}" data-k="${k}" value="${esc(B[k])}"></label>`;
    return `<div class="card" data-card="${esc(U.id)}" style="border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:10px;background:rgba(255,255,255,.03)">
      <div style="display:flex;gap:10px;align-items:flex-start"><canvas width="110" height="96" data-thumb="look:${esc(B.p)}" data-tint="${esc(tintStr(tintOf(B)))}" style="background:rgba(0,0,0,.25);border-radius:8px;flex:none"></canvas>
      <div style="flex:1;min-width:0"><b>${esc(U.id)}</b>${ed?' <span class="status">· not saved</span>':''}<br>
        <input data-u="${esc(U.id)}" data-k="name" value="${esc(this.edits['n:'+U.id]??U.name??'')}" placeholder="Name" style="width:100%;margin:3px 0">
        <textarea data-u="${esc(U.id)}" data-k="desc" rows="2" placeholder="What it is, how it fights" style="width:100%">${esc(this.edits['d:'+U.id]??U.desc??'')}</textarea></div></div>
      <div class="params" style="margin:6px 0 0"><label>Look<select data-u="${esc(U.id)}" data-k="p">${lookOptions(B.p)}</select></label>
        <label>Element<select data-u="${esc(U.id)}" data-k="el">${elementOptions(this.edits['e:'+U.id]??unitEl(U))}</select></label>
        ${num('hp','HP %',1,1000,5)}${num('atk','Attack %',0,1000,5)}${num('def','Resistance %',0,300,5)}${num('move','Move %',10,400,5)}${num('aspd','Attack speed %',10,400,5)}${num('reach','Reach px (0 = auto)',0,400,5)}${num('max','Most at once',1,10,1)}${tintFields(B,k=>`data-u="${esc(U.id)}" data-k="${k}"`)}${slotRows(B,k=>`data-u="${esc(U.id)}" data-k="${k}"`)}</div>
      <p class="hint" style="margin:6px 0">${used.length?'Copied into: '+used.map(esc).join(', ')+' (each copy keeps its own settings)':'Not used in any skill yet.'}</p>
      <div class="row" style="gap:6px;flex-wrap:wrap"><button data-usave="${esc(U.id)}" class="primary" ${ed?'':'disabled'}>Save</button><button data-utry="${esc(U.id)}">Try it</button><button data-udup="${esc(U.id)}">Copy</button><button data-udel="${esc(U.id)}" title="Delete this preset (skills keep their own copies)">Delete</button></div></div>`; },
  field(e){ const t=e.target, id=t.dataset.u, k=t.dataset.k; if(!id||!k) return; const U=beastDoc(id); if(!U) return;
    if(k==='name') this.edits['n:'+id]=t.value; else if(k==='desc') this.edits['d:'+id]=t.value; else if(k==='el') this.edits['e:'+id]=t.value;
    else if(/^(s\d(id|t)|biteId|biteFx|basic)$/.test(k)){ const o=this.edits[id]=this.edits[id]||{}, B=Object.assign(beastCfg(U),o); unitFieldSet(B,k,t.value); for(const f of ['skills','bite','basic']) o[f]=B[f]; if(e.type==='change'){ this.render(); return; } }
    else if(tintFieldSet(this.edits[id]=this.edits[id]||{},k,t)){ if(e.type==='change'){ this.render(); return; } }
    else { const o=this.edits[id]=this.edits[id]||{}; o[k]=(k==='p'||k==='skill')?t.value:(t.value===''?BEAST_DEF[k]:+t.value); }
    const c=t.closest('[data-card]'); if(c){ c.querySelector('[data-usave]').disabled=false; if(k==='p'){ c.querySelector('canvas').dataset.thumb='look:'+t.value; if(AT[t.value]) img(t.value); } } },
  async save(id){ const U=ALLY_PRESETS[id]; if(!U) return; const doc=Object.assign(clone(U),this.edits[id]||{});
    if(this.edits['n:'+id]!==undefined) doc.name=this.edits['n:'+id]; if(this.edits['d:'+id]!==undefined) doc.desc=this.edits['d:'+id]; if(this.edits['e:'+id]!==undefined) doc.el=this.edits['e:'+id];
    try{ const was=ALLY_PRESETS[id]; ALLY_PRESETS[id]=doc; try{ await savePresets(); }catch(e){ ALLY_PRESETS[id]=was; throw e; }
      delete this.edits[id]; delete this.edits['n:'+id]; delete this.edits['d:'+id]; delete this.edits['e:'+id]; this.render(); this.say('Saved '+id); }catch(err){ this.say('Could not save: '+err.message); } },
  async create(from,data){ const src=from?ALLY_PRESETS[from]:null, id=nextPresetId();
    const doc=Object.assign(data?clone(data):src?clone(src):blankAlly(),{id}); delete doc.from; if(src) doc.name=(src.name||'')+' (copy)';
    ALLY_PRESETS[id]=doc; try{ await savePresets(); this.render(); this.say('Made preset '+id+'.'); return id; }catch(err){ delete ALLY_PRESETS[id]; this.say('Could not save: '+err.message); } },
  async remove(id){ const was=ALLY_PRESETS[id]; if(!was) return; delete ALLY_PRESETS[id]; try{ await savePresets(); this.render(); this.say('Deleted preset '+id+'. Skills that copied it keep their copy.'); }catch(err){ ALLY_PRESETS[id]=was; this.say('Could not delete: '+err.message); } },
  tryIt(id){ location.hash='#skills'; setTimeout(()=>{ const A=allyFromPreset(id); if(!A) return; Object.assign(A,this.edits[id]||{}); play([{d:'summon',p:AT[A.p]&&AT[A.p].bd?A.p:'B01',ally:A}]); },300); }
};
$('#ugrid').addEventListener('input',e=>UNITS.field(e));
$('#ugrid').addEventListener('change',e=>{ UNITS.field(e); });
$('#ugrid').addEventListener('click',e=>{ const b=e.target.closest('button'); if(!b) return; const d=b.dataset;
  if(d.usave) UNITS.save(d.usave); else if(d.utry) UNITS.tryIt(d.utry); else if(d.udup) UNITS.create(d.udup); else if(d.udel){ if(b.dataset.armed){ UNITS.remove(d.udel); } else { b.dataset.armed=1; b.textContent='Delete? Click again'; setTimeout(()=>{ if(b.isConnected){ delete b.dataset.armed; b.textContent='Delete'; } },3000); } } });
$('#uNew').addEventListener('click',()=>UNITS.create());
$('#uq').addEventListener('input',()=>{ PAGER.reset('units'); UNITS.render(); }); $('#ukind').addEventListener('change',()=>{ PAGER.reset('units'); UNITS.render(); });
PAGER.on.units=()=>UNITS.render();

let curSkillId=null, W=null, savedW=null, tier=0, undoStack=[], dirty=false;
let curEl='', curSub='', CFG=null;
const DEFCFG={elements:[
  {id:'Kim',han:'金',name:'Metal',hex:'#e8b23a',fams:['gold','white']},
  {id:'Mộc',han:'木',name:'Wood',hex:'#5fd38a',fams:['green']},
  {id:'Thủy',han:'水',name:'Water',hex:'#7fc8ff',fams:['blue','cyan']},
  {id:'Hỏa',han:'火',name:'Fire',hex:'#ff7a3c',fams:['orange','red']},
  {id:'Thổ',han:'土',name:'Earth',hex:'#d9a35a',fams:['gold','orange']}],
 subs:[],
 rules:{main:{mp:0.8,dmg:1.2},dual:{mp:0.65,dmg:1.4},sub:{mp:0.9,dmg:1.15}}};
CFG=clone(DEFCFG);
function syncTypes(){ setTypes([...(CFG.elements||[]),...(CFG.subs||[])]); }
syncTypes();
const elOf=id=>CFG.elements.find(e=>e.id===id), subOf=id=>CFG.subs.find(e=>e.id===id);
const elHex=id=>(elOf(id)||subOf(id)||{}).hex||'#9a9a9a';
const REALMS=['Luyện Khí','Trúc Cơ','Kim Đan','Nguyên Anh','Hóa Thần','Luyện Hư','Hợp Đạo'];
const realmRank=r=>{ const i=REALMS.findIndex(x=>(r||'').startsWith(x)); return i<0?99:i; };
const skillHex=k=>k&&k.elements&&k.elements.length?elHex(k.elements[0]):(k&&k.subs&&k.subs.length?elHex(k.subs[0]):'#e8b23a');
const blankTiers=()=>[[],[],[],[]];
const CLASS_EL={s1:[['Kim'],[]],s2:[['Kim'],[]],s3:[['Mộc'],[]],s4:[['Mộc'],[]],s5:[['Thủy'],[]],s6:[['Thủy'],[]],s7:[['Hỏa'],[]],s8:[['Hỏa'],[]],s9:[['Thổ'],[]],s10:[['Thổ'],[]]};
const RMP={'Luyện Khí':[10,100],'Trúc Cơ':[18,140],'Kim Đan':[30,200],'Nguyên Anh':[50,300],'Hóa Thần':[80,450]};
function fromBuiltIn(){ SKILLS={}; }
function syncCombos(){ const C={}; for(const k of Object.values(SKILLS)) if(k.type==='combo') C[k.id]={name:k.name,layers:(k.tiers||[[]])[0]||[]}; if(W&&W.type==='combo') C[W.id]={name:W.name,layers:W.tiers[0]||[]}; COMBOS=C; }
BEFORE_PLAY=syncCombos;
let SRC='mine', MODE='skill', SKSRC='mine', CBSRC='combo';
const srcOk=k=>{ const c=k.type==='combo', g=k.source==='game';
  if(MODE==='combo') return c&&(SRC==='cmine'?!g:SRC==='cgame'?g:true);
  return !c&&(SRC==='all'||(SRC==='game'?g:!g)); };
let onlyMine=false;
function visibleSkills(){ return Object.values(SKILLS).filter(k=>srcOk(k)&&(!onlyMine||k.at)&&(!curEl||(curEl==='__none'?!(k.elements||[]).length:(k.elements||[]).includes(curEl)))&&(!curSub||(curSub==='__none'?!(k.subs||[]).length:(k.subs||[]).includes(curSub))))
  .sort((a,b)=>CFG.elements.findIndex(e=>e.id===(a.elements||[])[0])-CFG.elements.findIndex(e=>e.id===(b.elements||[])[0])||realmRank(a.realm)-realmRank(b.realm)||String(a.name).localeCompare(b.name)); }
const MODEK=()=>Object.values(SKILLS).filter(k=>(k.type==='combo')===(MODE==='combo'));
function countEl(id){ return MODEK().filter(k=>(k.elements||[]).includes(id)).length; }
function renderEls(){
  $('#els').innerHTML=`<button class="el" data-e="" style="--sc:#bbb" aria-pressed="${!curEl}">All <small>${MODEK().length}</small></button>`+
    CFG.elements.map(e=>`<button class="el" data-e="${esc(e.id)}" style="--sc:${esc(e.hex)}" aria-pressed="${curEl===e.id}"><span class="dot"></span>${esc(e.id)} ${esc(e.han||'')} <small>${countEl(e.id)}</small></button>`).join('')+
    `<button class="el" data-e="__none" style="--sc:#8a8a8a" aria-pressed="${curEl==='__none'}"><span class="dot"></span>No element <small>${MODEK().filter(k=>!(k.elements||[]).length).length}</small></button>`+
    `<button class="el" data-mine="1" style="--sc:var(--gold)" aria-pressed="${onlyMine}">✎ Edited by you <small>${MODEK().filter(k=>k.at).length}</small></button>`;
  const inEl=k=>!curEl||(curEl==='__none'?!(k.elements||[]).length:(k.elements||[]).includes(curEl));
  const subs=CFG.subs.filter(x=>!curEl||curEl==='__none'||!x.parent||x.parent===curEl||MODEK().some(k=>inEl(k)&&(k.subs||[]).includes(x.id)));
  $('#subs').style.display=CFG.subs.length?'':'none';
  $('#subs').innerHTML=`<button class="el" data-u="" style="--sc:#bbb" aria-pressed="${!curSub}">Any sub type</button><button class="el" data-u="__none" style="--sc:#8a8a8a" aria-pressed="${curSub==='__none'}"><span class="dot"></span>No sub type <small>${MODEK().filter(k=>inEl(k)&&!(k.subs||[]).length).length}</small></button>`+
    subs.map(x=>`<button class="el" data-u="${esc(x.id)}" style="--sc:${esc(x.hex)}" aria-pressed="${curSub===x.id}"><span class="dot"></span>${esc(x.id)} <small>${MODEK().filter(k=>(k.subs||[]).includes(x.id)&&inEl(k)).length}</small></button>`).join('');
  renderSubPanel(); renderElPanel();
  $('#filtOn').textContent=[curEl==='__none'?'no element':curEl,curSub==='__none'?'no sub type':curSub,onlyMine?'edited':''].filter(Boolean).join(', ');
  const e=elOf(curEl), u=subOf(curSub);
  $('#einfo').innerHTML=curEl==='__none'&&!u?'<h2>No element</h2><p>Skills with no main element. Instincts do not change their MP or damage.</p>':e||u?`<h2>${esc((u||e).id)}</h2><div class="han">${esc((u||e).han||'')}</div><p>${u?(u.parent?'Sub type, usually with '+esc(u.parent):'Sub type, not tied to an element')+' · ':''+esc(e.name||'')+' · '}colours: ${esc(((u||e).fams||[]).join(', '))}</p>`:'<h2>All elements</h2>';
  document.documentElement.style.setProperty('--c',W?skillHex(W):((u||e)||{}).hex||'#e8b23a');
}
function selectFilter(el,sub){
  if(!guard()) return;
  if(el!=null){ curEl=el; if(curSub&&curEl&&curSub!=='__none'&&curEl!=='__none'){ const u=subOf(curSub); if(u&&u.parent!==curEl&&!Object.values(SKILLS).some(k=>(k.elements||[]).includes(curEl)&&(k.subs||[]).includes(curSub))) curSub=''; } }
  if(sub!=null) curSub=sub;
  try{ localStorage.setItem('ws_filter',JSON.stringify([curEl,curSub])); }catch(e){}
  renderEls(); renderSkillList();
  const list=visibleSkills(); if(!W||!list.some(k=>k.id===curSkillId)) selectSkill(list[0]?.id||null,true);
}
let SA_FAMS=['white'], EA_FAMS=['white'];
function renderElPanel(){
  $('#elList').innerHTML=CFG.elements.length?CFG.elements.map((x,i)=>`<div><span class="dot" style="--sc:${esc(x.hex)}"></span><b>${esc(x.id)}</b> <small>${esc(x.han||'')} ${esc(x.name||'')} · ${esc((x.fams||[]).join(', '))}</small><button class="btn sm" data-rmel="${i}">Remove</button></div>`).join(''):'<p class="status">No elements yet.</p>';
  $('#ea_fams').innerHTML=Object.keys(FAM).map(f=>`<button type="button" data-fam="${f}" style="--sc:${FAM[f]}" aria-pressed="${EA_FAMS.includes(f)}"><span class="dot"></span>${f}</button>`).join('');
}
$('#ea_fams').addEventListener('click',e=>{ const b=e.target.closest('[data-fam]'); if(!b) return; const f=b.dataset.fam; EA_FAMS=EA_FAMS.includes(f)?EA_FAMS.filter(x=>x!==f):EA_FAMS.concat(f); renderElPanel(); });
$('#ea_save').addEventListener('click',async()=>{ const id=$('#ea_name').value.trim(); if(!id){ $('#ea_msg').textContent='Give it a name.'; return; }
  if(CFG.elements.concat(CFG.subs).some(x=>x.id.toLowerCase()===id.toLowerCase())){ $('#ea_msg').textContent='That name is taken.'; return; }
  const next=clone(CFG); next.elements.push({id,han:$('#ea_han').value.trim(),name:$('#ea_en').value.trim(),hex:$('#ea_hex').value,fams:EA_FAMS.length?EA_FAMS.slice():['white']});
  $('#ea_msg').textContent='Saving…';
  try{ await saveCfg(next); $('#ea_name').value=''; $('#ea_han').value=''; $('#ea_en').value=''; $('#ea_msg').textContent='Added “'+id+'”.'; }catch(err){ $('#ea_msg').textContent='Not saved: '+(err.message||err); } });
let rmEArm=-1, rmET=0;
$('#elList').addEventListener('click',async e=>{ const b=e.target.closest('[data-rmel]'); if(!b) return; const i=+b.dataset.rmel, x=CFG.elements[i];
  const users=Object.values(SKILLS).filter(k=>(k.elements||[]).includes(x.id));
  if(rmEArm!==i||Date.now()-rmET>4000){ rmEArm=i; rmET=Date.now(); b.textContent=users.length?`Remove from ${users.length} skill${users.length>1?'s':''} too?`:'Click to confirm'; return; }
  rmEArm=-1; const next=clone(CFG); next.elements.splice(i,1); next.subs.forEach(u=>{ if(u.parent===x.id) u.parent=''; });
  try{ await saveCfg(next);
    for(const k of users){ k.elements=(k.elements||[]).filter(s=>s!==x.id); if(db) await db.doc('skills/'+k.id).update({elements:k.elements}); }
    if(W&&(W.elements||[]).includes(x.id)){ W.elements=W.elements.filter(s=>s!==x.id); renderSkEls(); renderInst(); }
    if(curEl===x.id) curEl=''; renderEls(); renderSkillList(); }
  catch(err){ b.textContent='Not removed: '+(err.message||err); } });
function renderSubPanel(){
  $('#subList').innerHTML=CFG.subs.length?CFG.subs.map((x,i)=>`<div><span class="dot" style="--sc:${esc(x.hex)}"></span><b>${esc(x.id)}</b> <small>${esc(x.han||'')} · ${x.parent?'usually '+esc(x.parent):'any element'} · ${esc((x.fams||[]).join(', '))}</small><button class="btn sm" data-rmsub="${i}">Remove</button></div>`).join(''):'<p class="status">No sub types yet. Add the variant elements you want (for example Lôi, Băng, Phong).</p>';
  $('#sa_parent').innerHTML=`<option value="" ${curEl?'':'selected'}>None, any element</option>`+CFG.elements.map(e=>`<option value="${esc(e.id)}" ${e.id===curEl?'selected':''}>${esc(e.id)}</option>`).join('');
  $('#sa_fams').innerHTML=Object.keys(FAM).map(f=>`<button type="button" data-fam="${f}" style="--sc:${FAM[f]}" aria-pressed="${SA_FAMS.includes(f)}"><span class="dot"></span>${f}</button>`).join('');
}
$('#sa_fams').addEventListener('click',e=>{ const b=e.target.closest('[data-fam]'); if(!b) return; const f=b.dataset.fam; SA_FAMS=SA_FAMS.includes(f)?SA_FAMS.filter(x=>x!==f):SA_FAMS.concat(f); renderSubPanel(); });
async function saveCfg(next){ await writeDoc('config/elements',Object.assign(clone(next),{at:Date.now()})); CFG=next; syncTypes(); if(battleUI.fill) battleUI.fill(); renderEls(); renderSubPanel(); renderElPanel(); if(view==='elements') elFormFill(); renderSkillList(); if(W){ renderSkEls(); renderInst(); } }
$('#sa_save').addEventListener('click',async()=>{ const id=$('#sa_name').value.trim(); if(!id){ $('#sa_msg').textContent='Give it a name.'; return; }
  if(CFG.subs.some(x=>x.id.toLowerCase()===id.toLowerCase())||CFG.elements.some(x=>x.id.toLowerCase()===id.toLowerCase())){ $('#sa_msg').textContent='That name is taken.'; return; }
  const next=clone(CFG); next.subs.push({id,han:$('#sa_han').value.trim(),parent:$('#sa_parent').value,hex:$('#sa_hex').value,fams:SA_FAMS.length?SA_FAMS.slice():['white']});
  $('#sa_msg').textContent='Saving…';
  try{ await saveCfg(next); $('#sa_name').value=''; $('#sa_han').value=''; $('#sa_msg').textContent='Added “'+id+'”.'; }catch(err){ $('#sa_msg').textContent='Not saved: '+(err.message||err); } });
let rmArm=-1, rmT=0;
$('#subList').addEventListener('click',async e=>{ const b=e.target.closest('[data-rmsub]'); if(!b) return; const i=+b.dataset.rmsub, x=CFG.subs[i];
  const users=Object.values(SKILLS).filter(k=>(k.subs||[]).includes(x.id));
  if(rmArm!==i||Date.now()-rmT>4000){ rmArm=i; rmT=Date.now(); b.textContent=users.length?`Remove from ${users.length} skill${users.length>1?'s':''} too?`:'Click to confirm'; return; }
  rmArm=-1; const next=clone(CFG); next.subs.splice(i,1);
  try{ await saveCfg(next);
    for(const k of users){ k.subs=(k.subs||[]).filter(s=>s!==x.id); if(db) await db.doc('skills/'+k.id).update({subs:k.subs}); }
    if(W&&(W.subs||[]).includes(x.id)){ W.subs=W.subs.filter(s=>s!==x.id); renderSkEls(); renderInst(); }
    if(curSub===x.id) curSub=''; renderEls(); renderSkillList(); }
  catch(err){ b.textContent='Not removed: '+(err.message||err); } });
// wide screens give the list a tab of its own: more fit on a page
const WIDE=matchMedia('(min-width:1000px) and (min-height:560px)'); let PER=WIDE.matches?40:10; WIDE.addEventListener('change',()=>{ PER=WIDE.matches?40:10; SKPAGE_FOR=null; if(D) renderSkillList(); });
let SKPAGE=0, SKQ='', SKPAGE_FOR=null;
function renderSkillList(){
  let list=visibleSkills(); if(curSkillId&&SKILLS[curSkillId]&&srcOk(SKILLS[curSkillId])&&!list.some(k=>k.id===curSkillId)) list.unshift(SKILLS[curSkillId]);
  if(SKQ){ const q=SKQ.toLowerCase(); list=list.filter(k=>String(k.name||'').toLowerCase().includes(q)||String(k.id||'').toLowerCase().includes(q)||String(k.han||'').toLowerCase().includes(q)); }
  const pages=Math.max(1,Math.ceil(list.length/PER));
  if(SKPAGE_FOR!==curSkillId){ SKPAGE_FOR=curSkillId; const i=list.findIndex(k=>k.id===curSkillId); if(i>=0) SKPAGE=Math.floor(i/PER); }
  SKPAGE=Math.min(Math.max(0,SKPAGE),pages-1); const total=list.length; list=list.slice(SKPAGE*PER,SKPAGE*PER+PER);
  $('#skPager').innerHTML=total>PER?`<button class="btn sm" data-pg="-1" ${SKPAGE?'':'disabled'} aria-label="Previous page">‹</button><span>${SKPAGE*PER+1}–${Math.min(total,SKPAGE*PER+PER)} of ${total}</span><button class="btn sm" data-pg="1" ${SKPAGE<pages-1?'':'disabled'} aria-label="Next page">›</button>`:(total?`<span>${total} ${MODE==='combo'?'combo':'skill'}${total>1?'s':''}</span>`:'');
  $('#sklist').innerHTML=list.map(k=>`<button data-k="${esc(k.id)}" aria-pressed="${k.id===curSkillId}"><b>${ICONS.html(k.icon,22)}<span class="nm">${esc((W&&W.id===k.id?W.name:k.name)||'(unnamed)')}</span></b>${UNSAVED.has(k.id)?'<span class="dirty">not saved</span>':PUB.on[k.id]?'<span class="live" title="Published: new games have it">● in games</span>':PUB.builtIn.has(k.id)?'<span class="status" title="New games have the version built into the game. Publish to replace it.">built-in</span>':k.type==='attack'||k.type==='combo'?'<span></span>':`<span class="tag">${esc(k.type)}</span>`}<small>${(k.elements||[]).length||(k.subs||[]).length?'':''}${(k.elements||[]).map(x=>`<span class="eb" style="--sc:${esc(elHex(x))}">${esc(x)}</span>`).join('')}${(k.subs||[]).map(x=>`<span class="eb" style="--sc:${esc(elHex(x))}">${esc(x)}</span>`).join('')}${esc(k.realm||'')}<code class="kid" title="ID">${esc(k.id)}</code></small></button>`).join('')||`<p class="status">${SKQ?'Nothing matches that name.':onlyMine?'Nothing edited by you matches this filter.':MODE==='combo'?'No combos here yet. Press + New combo above.':'No skills with this element yet. Press + New skill above.'}</p>`;
  const hid=Object.values(SKILLS).filter(srcOk).length-visibleSkills().length; if(hid>0) $('#sklist').insertAdjacentHTML('beforeend',`<p class="status" style="margin:8px 0 0">${hid} more ${MODE==='combo'?'combo':'skill'}${hid===1?' is':'s are'} hidden by the element filter. <button class="btn sm" data-showall="1">Show all</button></p>`);
  renderEls();
}
// an empty level: what to do next
function emptyLevel(){ if(tier) return `<p class="hint">T${tier+1} is empty: in games it plays the level below. Add pieces to make it stronger.</p>`;
  return MODE==='combo'?'<p class="hint">Add the pieces this combo is made of.</p>':'<ol class="steps"><li>Name the skill and pick its element.</li><li><b>Add a piece</b>: the picture that flies, falls or appears.</li><li>Watch it on the stage and adjust it. T2 to T4 are the stronger levels.</li><li>Save, then <b>Publish</b> to put it in games.</li></ol>'; }
function guard(){ if(dirty&&!confirmLeave){ askLeave(); return false;} confirmLeave=false; return true; }
let confirmLeave=false;
// asks first, then does what was clicked
let lastClick=null; document.addEventListener('click',e=>{ if(!e.target.closest('dialog')) lastClick=e.target.closest('button'); },true);
function askLeave(){ const b=lastClick, id=b&&b.dataset.k; askYes(`"${W.name||W.id}" has unsaved changes.`,'Leave without saving','Keep editing').then(y=>{ const t=id?document.querySelector(`#sklist [data-k="${CSS.escape(id)}"]`):b; if(y&&t){ confirmLeave=true; t.click(); confirmLeave=false; } }); }
const UNSAVED=new Set(); // new or duplicated items not saved yet: dropped when you move on without saving
function selectSkill(id,force){
  if(!force&&!guard()) return;
  if(curSkillId&&curSkillId!==id&&UNSAVED.has(curSkillId)){ delete SKILLS[curSkillId]; UNSAVED.delete(curSkillId); }
  curSkillId=id; const k=SKILLS[id];
  W=k?clone(k):null; savedW=k?clone(k):null; undoStack=[]; setDirty(false);
  if(W) normSkill(W);
  tier=0; renderSkillList(); renderSkill(); renderBack();
}
const FXDEF={poison:{label:'Poison: damage over time',f:[['chance','Chance %',100]],db:'poison'},
 slow:{label:'Slow',f:[['chance','Chance %',100]],db:'move'},
 flinch:{label:'Flinch: hurt pose, stops moving briefly',f:[['chance','Chance %',100]],db:'flinch'},
 stun:{label:'Stun',f:[['chance','Chance %',20]],db:'paralyze'},
 frost:{label:'Frost: cuts HP and MP regeneration, and healing received',f:[['chance','Chance %',100]],db:'frost'},
 hot:{label:'Regeneration (heal over time): on friends healed by this skill, the reverse of poison',f:[['chance','Chance %',100],['pct','Heal per tick, % of the heal',30],['ticks','Ticks',6],['secs','Over seconds',3.3]]},
 knock:{label:'Knockback',f:[['chance','Chance %',30],['px','Distance px',60]]},
 resdown:{label:'Lower a resistance',f:[['chance','Chance %',100],['type','Resistance','']],db:'res'}};
function skillModel(k,t){ const was=DB_LV; DB_LV=t; let M; try{ M=dmgModel(((k.tiers||[])[t])||[],skillDtype(k),k.fx||{}); } finally{ DB_LV=was; } const power=+k.power||0; return {M,B:balTarget(M,cdOf(k,t),power||BAL.power),power}; }
// Balancing: one scale for the whole skill, set so its first damaging level meets the target; higher levels keep the design
// (more pieces = more damage) but must do at least BAL.grow more per cast and per second than the level below, and at most BAL.cap more per second.
const NICE_CD=[0,1,1.5,2,2.5,3,4,5,6,8,10,12,15,20];
function scaleShares(ls,f){ const walk=(arr,child)=>(arr||[]).forEach(L=>{ if(!L||!L.p) return; if(!isRide(L)&&!(child===false&&+L.leash>0)){ const R=resolveDmg(L,child); if(R.x>0&&R.type!=='heal'&&R.type!=='buff') L.share=Math.max(1,Math.round(R.share*f)); } walk(L.hit,true); }); walk(ls,false); }
function fitLevel(k,t,wantF){ for(let pass=0;pass<4;pass++){ const F=skillModel(k,t).M.F; if(!(F>0)||Math.abs(wantF/F-1)<0.015) return; scaleShares(k.tiers[t],wantF/F); } }
function levelStats(k,t){ const {M}=skillModel(k,t), at=COMBAT.attack_frames(BAL.aspd)*1000/18, C=Math.max(cdOf(k,t)*1000,at), pc=(+k.power||0)/100*COMBAT.level_mult(t)*M.F; return {F:M.F,C,pc,ps:pc/(C/1000)}; }
function balanceSkill(k){ const n=Math.min(4,k.levels||4); if(!+k.power) return [];
  if(!Array.isArray(k.cd)) k.cd=[0,0,0,0].map(()=>+k.cd||0);
  const first=Array.from({length:n},(_,t)=>t).find(t=>skillModel(k,t).M.F>0); if(first==null) return [];
  // 1. one factor for every level, from the first damaging level
  const {M,B}=skillModel(k,first), f=B.F/M.F; for(let t=0;t<n;t++) scaleShares(k.tiers[t],f);
  fitLevel(k,first,B.F);
  // 2. each higher level grows, within limits
  for(let t=first+1;t<n;t++){ const P=levelStats(k,t-1); let S=levelStats(k,t); if(!(S.F>0)) continue;
    const lo=P.ps*BAL.grow, hi=P.ps*BAL.cap; if(S.ps<lo) fitLevel(k,t,S.F*lo/S.ps); else if(S.ps>hi) fitLevel(k,t,S.F*hi/S.ps);
    S=levelStats(k,t);
    if(S.pc<P.pc*BAL.grow){ // per cast too small: a longer cooldown lets each cast hit harder at the same damage per second
      const needC=P.pc*BAL.grow/S.ps*1000, cd=NICE_CD.find(x=>x*1000>=needC)||NICE_CD[NICE_CD.length-1]; k.cd[t]=cd; const C=Math.max(cd*1000,S.C); fitLevel(k,t,S.F*C/S.C); } }
  return Array.from({length:n},(_,t)=>({t,...levelStats(k,t)})); }
function renderDmg(){ const o=document.getElementById('dmgOut'); if(!o||!W) return;
  const healLine=()=>{ const {M}=skillModel(W,tier); if(!(M.H>0)) return ''; const hot=W.fx&&W.fx.hot&&W.fx.hot.on;
    return `<p class="status" style="margin:8px 0 0">Healing (T${tier+1}): up to <b>${Math.round(BS.atk*(+W.power||0)/100*COMBAT.level_mult(tier)*1.1*M.H).toLocaleString()} HP</b> per cast on one friend (Attack ${BS.atk} × Power ${+W.power||0}% × level × 1.1 × heal factor ${M.H.toFixed(2)}${hot?', heal over time included':''}), times the friend's healing effectiveness (100 %, less while frosted). Heal pieces: ${M.rows.filter(r=>r.type==='heal').map(r=>'#'+r.path+' '+r.p).join(', ')}.</p>`; };
  if(W.type!=='attack'){ o.innerHTML='<p class="hint" style="margin:6px 0 0">Only attack skills deal damage. Pieces of buffs, debuffs and passives with impacts apply the skill\'s statuses; with Power 0 they deal no damage.</p>'+healLine(); return; }
  const n=Math.min(4,W.levels||4), at=atkMs(), fmt=x=>Math.round(x).toLocaleString(), pct=x=>(x>=0?'+':'')+Math.round(x*100)+'%';
  const rowsT=Array.from({length:n},(_,t)=>{ const {M,B,power}=skillModel(W,t), cd=cdOf(W,t), C=Math.max(cd*1000,at), max=BS.atk*power/100*COMBAT.level_mult(t)*1.1*M.F, off=B.F>0?M.F/B.F-1:0;
    return `<tr${t===tier?' style="font-weight:600"':''}><td>T${t+1}</td><td>${M.F.toFixed(2)}</td><td>${cd||0}</td><td>${fmt(max)}</td><td>${fmt(max/(C/1000))}</td><td>${M.F>0?B.F.toFixed(2)+' ('+(Math.abs(off)<0.05?'balanced':pct(off))+')':'—'}</td><td>${M.other>0?'+'+M.other.toFixed(2)+' on other targets':''}</td></tr>`; }).join('');
  const {M}=skillModel(W,tier), dmgRows=M.rows.filter(r=>r.f>0||r.type==='heal'||r.type==='buff');
  o.innerHTML=`<div class="scroll"><table class="eltab" style="margin-top:6px"><thead><tr><th>Level</th><th>Damage factor F</th><th>Cooldown s</th><th>Max per cast</th><th>Max per second</th><th>Target F (T1 rule)</th><th></th></tr></thead><tbody>${rowsT}</tbody></table></div>
   <p class="hint" style="margin:6px 0 0">Max per cast = Attack (${BS.atk}) × Power ${+W.power||0}% × level × 1.1 × F, before resistance and instinct. Per second = per cast ÷ the longer of the cooldown and one attack (${Math.round(at)} ms at ${BS.aspd}% attack speed). F adds up, for every piece: pieces that can reach one target × impacts × share %, plus poison ticks and the pieces they spawn.</p>
   ${dmgRows.length?`<div class="scroll"><table class="eltab" style="margin-top:6px"><thead><tr><th>T${tier+1} piece</th><th>Move</th><th>Reach</th><th>Impacts</th><th>Share %</th><th>Type</th><th>Radius px</th><th>Adds to F</th></tr></thead><tbody>${dmgRows.map(r=>`<tr><td>#${r.path} ${r.p}</td><td>${esc(DEL[r.d]?.label||r.d)}</td><td>${r.N}</td><td>${r.X}</td><td>${r.S}</td><td>${esc(r.type)}${r.pois?' · poison '+r.pois.toFixed(2):''}</td><td>${r.rad}</td><td>${r.f.toFixed(2)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="hint">No piece in this level deals damage yet.</p>'}
   ${healLine()}
   <div class="row" style="margin-top:8px"><button type="button" class="btn sm" id="balSkill">Balance damage shares (all levels)</button><span class="status" id="balMsg"></span></div>
   <p class="hint" style="margin:6px 0 0">Balance target: as much damage per second as a Power ${BAL.power}% single hit every attack at ${BAL.aspd}% attack speed, × ${BAL.multi} for damage that hits several targets (AoE, pass through, every-target pieces), × ${1+BAL.cdBonus} when a cooldown longer than one attack makes the hero wait. Balancing sets this target at the first level that deals damage and scales every level by the same amount, so your design decides how much more the higher levels do. Each higher level must still do at least ${Math.round((BAL.grow-1)*100)}% more per cast and per second than the level below and at most ${Math.round((BAL.cap-1)*100)}% more per second; a level that falls short per cast gets a longer cooldown. Only share % (and, when needed, cooldowns) change; pieces and impacts stay as they are.</p>`; }
document.addEventListener('click',e=>{ if(e.target.id!=='balSkill'||!W) return; pushUndo(); const r=balanceSkill(W); setDirty(true); renderSkill(); setTimeout(()=>{ const m=document.getElementById('balMsg'); if(m) m.textContent=r.length?'Balanced: '+r.map(x=>'T'+(x.t+1)+' '+Math.round(x.ps*100)+'% per second').join(', ')+' (of Attack). Undo puts it back.':'Nothing to balance.'; },10); });
function renderFx(){ const fx=(W&&W.fx)||{};
  $('#fxForm').innerHTML=Object.entries(FXDEF).map(([k,d])=>{ const o=fx[k]||{};
    return `<div class="form" style="margin-top:8px"><label style="grid-column:1/-1;display:flex;flex-direction:row;align-items:center;gap:10px;font-weight:600;min-height:32px"><input type="checkbox" style="width:18px;height:18px;margin:0" data-fx="${k}" data-fk="on" ${o.on?'checked':''}> ${d.label}</label>${o.on?d.f.map(([f,lab,def])=>f==='mode'?`<label>${lab}<select data-fx="${k}" data-fk="mode">${[['refresh','Refresh the duration'],['stack','Stack the damage'],['ignore','Ignore until it ends']].map(([x,n])=>`<option value="${x}" ${(o.mode||'refresh')===x?'selected':''}>${n}</option>`).join('')}</select></label>`:f==='maxStack'&&(o.mode||'refresh')!=='stack'?'':f==='type'?`<label>${lab}<select data-fx="${k}" data-fk="type">${RES.map(r=>`<option value="${r[0]}" ${(o.type||'phys')===r[0]?'selected':''}>${r[1]}</option>`).join('')}</select></label>`:`<label>${lab}<input type="number" step="any" min="0" data-fx="${k}" data-fk="${f}" value="${esc(o[f]??def)}"></label>`).join('')+(d.db?`<span class="hint" style="align-self:center">T1/T2/T3/T4: ${esc(dbText({stat:d.db,type:o.type||'phys'}))}</span>`:''):''}</div>`; }).join('')
    +((typeInfo(skillDtype(W)).fx||{}).kind==='poison'?'<p class="status" style="margin:8px 0 0">This skill deals poison damage: every hit deals its damage at once, then poisons the enemy (100 % chance): '+dbText(POISON_DEF)+' (T1/T2/T3/T4).</p>':'')+'<p class="hint" style="margin:8px 0 0">These come on top of the status the damage type itself causes, which you set per element and sub type in the Elements tab. How strong a debuff is and how long it lasts comes from the skill level (T1–T4), the same for every skill. The same debuff at the same level renews itself, whoever gives it; different levels run side by side and add up to a cap. Ice hits usually slow, lightning skills often stun, curses lower a resistance for a while. Statuses are rolled on every hit from a damaging piece.</p>';
  const B=(W&&W.buffs)||[], opt=(o,v)=>Object.entries(o).map(([k,l])=>`<option value="${k}" ${v===k?'selected':''}>${esc(l)}</option>`).join('');
  $('#fxForm').insertAdjacentHTML('beforeend',`<div style="margin-top:12px"><b>Buffs and debuffs</b><p class="hint" style="margin:2px 0 6px">What this skill gives its targets for a few seconds: positive values are buffs, negative values debuffs. Enemies get theirs from the damage pieces that hit them (an attack can deal damage and debuff at once); friends from pieces set to "Heals friends" or "Buffs friends"; the hero and the team when the skill is cast.</p>
    ${B.map((b,i)=>`<div class="form" style="margin-top:6px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));align-items:end">
      <label>Given to<select data-bf="${i}" data-bk="who">${opt(BWHO,b.who||'enemy')}</select></label>
      <label>Stat<select data-bf="${i}" data-bk="stat">${opt(BSTATS,b.stat||'move')}</select></label>
      ${b.stat==='res'?`<label>Resistance<select data-bf="${i}" data-bk="type">${opt(Object.assign({all:'All'},Object.fromEntries(RES.map(r=>[r[0],r[1]]))),b.type||'all')}</select></label>`:''}
      ${(b.who||'enemy')==='enemy'&&dbKind(b.stat,b.type)?`<span class="hint">T1/T2/T3/T4: ${esc(dbText(b))}</span>`:`<label>${b.stat==='res'?'Points (+ / −)':'Value % (+ / −)'}<input type="number" step="1" data-bf="${i}" data-bk="val" value="${esc(b.val??'')}" placeholder="${b.who==='enemy'?'-20':'20'}"></label>
      <label>Seconds<input type="number" min="0.1" step="0.5" data-bf="${i}" data-bk="secs" value="${esc(b.secs??5)}"></label>`}
      <label>Chance %<input type="number" min="0" max="100" step="5" data-bf="${i}" data-bk="chance" value="${esc(b.chance??100)}"></label>
      <button type="button" class="btn sm" data-bfdel="${i}" aria-label="Remove this buff">Remove</button></div>`).join('')}
    <button type="button" class="btn sm" data-bfadd="1" style="margin-top:8px">+ Add buff or debuff</button></div>`);
  const on=Object.values(fx).filter(o=>o&&o.on).length+B.length; $('#fxBox').querySelector('summary').textContent='Status effects, buffs and debuffs'+(on?` (${on} on)`:''); }
$('#fxForm').addEventListener('click',e=>{ if(!W) return; const a=e.target.closest('[data-bfadd],[data-bfdel]'); if(!a) return; pushUndo(); W.buffs=W.buffs||[];
  if(a.dataset.bfadd) W.buffs.push({who:'enemy',stat:'move',val:-20,secs:5,chance:100}); else W.buffs.splice(+a.dataset.bfdel,1);
  if(!W.buffs.length) delete W.buffs; setDirty(true); renderFx(); });
$('#fxForm').addEventListener('change',e=>{ const el=e.target.closest('[data-bf]'); if(!el||!W) return; pushUndo(); const b=W.buffs[+el.dataset.bf], k=el.dataset.bk;
  b[k]=(k==='who'||k==='stat'||k==='type')?el.value:(el.value===''?'':+el.value); if(k==='stat'&&el.value!=='res') delete b.type; if(k==='stat'&&BDEFVAL[el.value]!=null) b.val=(b.who==='enemy'?-1:1)*BDEFVAL[el.value]; setDirty(true); if(k==='stat'||k==='who'||k==='type') renderFx(); });
$('#fxForm').addEventListener('change',e=>{ const el=e.target.closest('[data-fx]'); if(!el||!W) return; pushUndo(); W.fx=W.fx||{}; const k=el.dataset.fx, f=el.dataset.fk, o=W.fx[k]=W.fx[k]||{};
  if(f==='on'){ o.on=el.checked?1:0; if(o.on) for(const [ff,,def] of FXDEF[k].f) if(o[ff]==null) o[ff]=ff==='type'?'phys':ff==='mode'?'refresh':def; } else o[f]=(f==='type'||f==='mode')?el.value:(el.value===''?'':+el.value);
  setDirty(true); renderFx(); });
function normSkill(k){
  if(k.type==='combo') k.levels=1;
  if(Array.isArray(k.tiers)) k.tiers=k.tiers.map(t=>Array.isArray(t)?upgradeLayers(t):t);
  k.tiers=Array.isArray(k.tiers)?k.tiers:blankTiers(); while(k.tiers.length<4) k.tiers.push([]);
  k.text=Array.isArray(k.text)?k.text:['','','','']; while(k.text.length<4) k.text.push('');
  if(k.show&&k.show.length&&k.tiers.every(t=>!t.length)) k.tiers[0]=k.show;
  delete k.show; delete k.sect; delete k.order; k.elements=k.elements||[]; k.subs=k.subs||[];
  if(!k.levels){ const last=k.tiers.reduce((m,t,i)=>t.length?i+1:m,0); k.levels=k.type==='attack'?4:Math.max(1,last); }
  k.levels=Math.min(4,Math.max(1,+k.levels||1)); return k; }
function setDirty(d){ dirty=d; $('#skMsg').innerHTML=d?'<span class="dirty">Unsaved changes</span>':(W?'Saved':''); renderPub(); }
function pushUndo(){ undoStack.push(clone(W)); if(undoStack.length>40) undoStack.shift(); }
function curLayers(){ if(!W) return []; return W.tiers[tier]; }
function setCurLayers(ls){ W.tiers[tier]=ls; }

const SKMAIN=['name','icon','type','power','mp','cd']; let SKREST=false;   // shown first; the rest is under More settings
const SKF=[['name','Name','text'],['han','Chinese','text'],['icon','Icon','icon'],['tn','Name of this level','tn'],['realm','Realm / level','realm'],['mp','MP cost','mpT'],['power','Power % (damage)','num'],['type','Type','type'],['levels','Animation levels','lv'],['voice','Cast voice','voice'],['pose','Caster move','pose'],['atk','Attack','atk'],['dtype','Damage type','dtype'],['range','Range px','range'],['cd','Cooldown s (this level)','cd'],['effect','Effect (damage, slow, stun…)','area2'],['desc','Description (what it should look like)','area']];
// each level (T1-T4) may have its own name: W.tn[t] = {vi, han, by, alts:[{by, vi, han, why}]}
function tierName(k,t){ const n=k&&k.tn&&k.tn[t]; return n&&n.vi?n.vi:''; }
function tierLabel(k,t){ const n=tierName(k,t); return n?n+(k.tn[t].han?' '+k.tn[t].han:''):''; }
function tnField(){ const n=(W.tn&&W.tn[tier])||{}, alts=n.alts||[];
  return `<label>Name of T${tier+1} (Hán Việt)<input type="text" data-f="tnv" value="${esc(n.vi||'')}" placeholder="${esc(W.name||'')} T${tier+1}"></label><label>T${tier+1} in Chinese<input type="text" data-f="tnh" value="${esc(n.han||'')}"></label>`
   +(alts.length?`<label>Suggested names for T${tier+1}<select data-f="tnalt"><option value="">Pick a suggestion…</option>${alts.map((a,i)=>`<option value="${i}" ${a.vi===n.vi?'selected':''}>${esc(a.by)}: ${esc(a.vi)} ${esc(a.han||'')}${a.why?' — '+esc(a.why):''}</option>`).join('')}</select></label>`:''); }
function renderSkill(){
  setTimeout(renderFx,0);
  const has=!!W;
  $('#skCard').hidden=!has; renderPub();
  $('#lvCard').hidden=$('#skMore').hidden=!has;
  $('#saveSkill').disabled=!has;
  if(!has){ $('#tiers').innerHTML=''; $('#layers').innerHTML=''; play([]); return; }
  const field=fields=>fields.map(([k,l,t])=>t==='icon'?ICONS.field(W):t==='tn'?`<span id="tnBox" style="display:contents">${tnField()}</span>`:t==='mpT'?`<label id="mpBox">MP cost (T${tier+1})<input type="number" inputmode="decimal" min="0" step="1" data-f="mpT" value="${esc(Array.isArray(W.mp)?(W.mp[tier]||''):(W.mp||''))}" placeholder="${mpOf(W,tier)}" title="${Array.isArray(W.mp)?'This T\'s own MP cost':'One cost for the skill: T2-T4 add 30 % each ('+[0,1,2,3].map(i=>mpOf(W,i)).join(' / ')+'). Typing here gives each T its own cost.'}"></label>`:t==='cd'?`<label>Cooldown s (T${tier+1})<input type="number" inputmode="decimal" min="0" step="0.5" data-f="cd" value="${esc(cdOf(W,tier)||'')}" placeholder="0"></label>`:t==='num'?`<label>${l}<input type="number" inputmode="decimal" min="0" step="1" data-f="${k}" value="${esc(W[k]??'')}"></label>`:t==='realm'?`<label>${l}<input data-f="realm" list="realms" value="${esc(W.realm||'')}" maxlength="60"><datalist id="realms">${REALMS.map(r=>`<option value="${r}">`).join('')}</datalist></label>`:t==='voice'?`<label>${l}<select data-f="voice"><option value="">None</option>${D.sounds.filter(x=>x.voice).map(x=>`<option value="${x.id}" ${W.voice===x.id?'selected':''}>${x.id} · ${esc(x.name)}</option>`).join('')}</select></label>`:t==='dtype'?`<label>${l}<select data-f="dtype">${typeOptions(W.dtype||'auto',['auto','Auto: '+typeName(skillDtype(Object.assign({},W,{dtype:'auto'})))+' (from element)'])}</select></label>`:t==='atk'?`<label>${l}<select data-f="atk"><option value="range" ${(W.atk||'range')==='range'?'selected':''}>Ranged</option><option value="melee" ${W.atk==='melee'?'selected':''}>Melee</option></select></label>`:t==='range'?((W.atk||'range')==='range'?`<label>${l}<input type="number" inputmode="numeric" min="80" max="900" step="10" data-f="range" value="${esc(W.range??400)}"></label>`:''):t==='pose'?`<label>${l}<select data-f="pose">${Object.entries(POSES).map(([x,n])=>`<option value="${x}" ${(W.pose||'cast')===x?'selected':''}>${n}</option>`).join('')}</select></label>`:t==='lv'?`<label>${l}<select data-f="levels">${[1,2,3,4].map(x=>`<option value="${x}" ${+W.levels===x?'selected':''}>${x}</option>`).join('')}</select></label>`:t==='type'?`<label>${l}<select data-f="${k}">${TYPES.filter(x=>x!=='beast'||W.type==='beast').map(x=>`<option ${W.type===x?'selected':''}>${x}</option>`).join('')}</select></label>`
    : t==='text'?`<label${k==='name'?' data-first':''}>${l}<input data-f="${k}" value="${esc(W[k]||'')}" maxlength="120"></label>`
    : `<label class="full">${l}<textarea data-f="${k}" rows="${t==='area'?3:2}" maxlength="2000">${esc(W[k]||'')}</textarea></label>`).join(''), used=SKF.filter(([k])=>MODE!=='combo'||['name','han','icon','desc'].includes(k)), main=used.filter(([k])=>SKMAIN.includes(k)), more=used.filter(([k])=>!SKMAIN.includes(k));
  const idBox=`<label>ID<span class="row" style="gap:4px"><input readonly value="${esc(W.id)}" style="flex:1;font-family:ui-monospace,monospace" aria-label="${MODE==='combo'?'Combo':'Skill'} ID" data-selall><button type="button" class="btn sm" data-copyid="${esc(W.id)}">Copy</button></span></label>`;
  const group=(title,keys,extra='')=>{ const h=field(more.filter(([k])=>keys.includes(k)))+extra; return h?`<div class="sgrp"><h4>${title}</h4><div class="form">${h}</div></div>`:''; };
  const texts=field(more.filter(([k])=>k==='effect'||k==='desc'));
  $('#skForm').innerHTML=field(main)+`<details class="more" id="skRest" ${SKREST?'open':''}><summary>More settings<small>${MODE==='combo'?'Chinese name, description, ID':'names, casting, range, descriptions, ID'}</small></summary>
    ${MODE==='combo'?group('Chinese name and ID',['han'],idBox):group('Names',['han','tn'])}${group('Casting',['pose','voice','atk','range','dtype'])}<div class="sgrp"><h4>${MODE==='combo'?'Description':'Descriptions'}</h4><div class="txt2 form">${texts}</div></div>${MODE==='combo'?'':group('Realm, levels and ID',['realm','levels'],idBox)}</details>`;
  $('#skRest').addEventListener('toggle',e=>{ SKREST=e.target.open; });
  if(W.type==='beast'){ const tl=$('#skForm select[data-f="type"]'), at=tl&&tl.closest('label'); if(at) at.insertAdjacentHTML('afterend',beastPanel()); else $('#skForm').insertAdjacentHTML('afterbegin',beastPanel()); }   // right under Type
  renderSkEls(); renderInst(); renderTierBar(); renderLayers(); replay();
}
function renderSkEls(){
  const tags=(W.elements||[]).concat(W.subs||[]);
  const opts=sel=>`<option value="" ${!sel?'selected':''}>None</option><optgroup label="Elements">${CFG.elements.map(e=>`<option value="${esc(e.id)}" ${sel===e.id?'selected':''}>${esc(e.id)} ${esc(e.han||'')}</option>`).join('')}</optgroup>${CFG.subs.length?`<optgroup label="Sub types">${CFG.subs.map(x=>`<option value="${esc(x.id)}" ${sel===x.id?'selected':''}>${esc(x.id)} ${esc(x.han||'')}</option>`).join('')}</optgroup>`:''}`;
  $('#skEls').innerHTML=`<div class="form"><label>Element<select data-tag="0">${opts(tags[0]||'')}</select></label><label>Second element<select data-tag="1">${opts(tags[1]||'')}</select></label>
    <p class="status" style="grid-column:1/-1;margin:0">${W.at?'Last saved '+esc(new Date(W.at).toLocaleString()):''}${tags.length>2?' · also tagged '+esc(tags.slice(2).join(', '))+' (kept)':''}</p></div>`;
  document.documentElement.style.setProperty('--c',skillHex(W));
}
$('#skEls').addEventListener('change',e=>{ const sel=e.target.closest('select[data-tag]'); if(!sel) return; pushUndo();
  const tags=(W.elements||[]).concat(W.subs||[]); tags[+sel.dataset.tag]=sel.value;
  const pick=[tags[0]||'',tags[1]||''].filter((x,i,a)=>x&&a.indexOf(x)===i).concat(tags.slice(2).filter(Boolean));
  W.elements=pick.filter(x=>elOf(x)); W.subs=pick.filter(x=>subOf(x)&&!elOf(x));
  setDirty(true); renderSkEls(); renderInst(); });
// instinct check
let INST=[]; try{ INST=JSON.parse(localStorage.getItem('ws_inst')||'[]'); }catch(e){}
function instMult(k,inst){ const R=CFG.rules, E=k.elements||[], U=k.subs||[]; let mp=1,dmg=1; const why=[];
  const mE=E.filter(x=>inst.includes(x));
  if(E.length===2&&mE.length===2){ mp*=R.dual.mp; dmg*=R.dual.dmg; why.push(`both main elements match (${E.join(' + ')}): MP ×${R.dual.mp}, damage ×${R.dual.dmg}`); }
  else if(mE.length){ mp*=R.main.mp; dmg*=R.main.dmg; why.push(`main element ${mE[0]} matches: MP ×${R.main.mp}, damage ×${R.main.dmg}`); }
  U.filter(x=>inst.includes(x)).forEach(x=>{ mp*=R.sub.mp; dmg*=R.sub.dmg; why.push(`sub type ${x} matches: MP ×${R.sub.mp}, damage ×${R.sub.dmg}`); });
  return {mp,dmg,why}; }
function renderInst(){
  if(!W) return;
  $('#instPick').innerHTML=CFG.elements.concat(CFG.subs).map(x=>`<button type="button" data-in="${esc(x.id)}" style="--sc:${esc(x.hex)}" aria-pressed="${INST.includes(x.id)}"><span class="dot"></span>${esc(x.id)}</button>`).join('');
  const r=instMult(W,INST), mp=mpOf(W,tier)||0, pw=+W.power||0, neutral=!(W.elements||[]).length&&!(W.subs||[]).length;
  if(neutral){ $('#instOut').innerHTML=`<p class="status">This skill has no element or sub type, so instincts don't change it: MP ${mp||'—'}, damage ${pw?pw+'%':'normal'} for everyone.</p>`; return; }
  $('#instOut').innerHTML=INST.length?`<div class="num"><span>MP <b>${mp?Math.round(mp*r.mp):'—'}</b> ${mp?`<span class="status">base ${mp}, ×${r.mp.toFixed(2)}</span>`:''}</span><span>Damage <b>${pw?Math.round(pw*r.dmg)+'%':'×'+r.dmg.toFixed(2)}</b> ${pw?`<span class="status">base ${pw}%, ×${r.dmg.toFixed(2)}</span>`:''}</span></div>${r.why.length?r.why.map(w=>`<div class="status">${esc(w)}</div>`).join(''):'<div class="status">No instinct matches this skill: full MP cost, normal damage.</div>'}`:'<p class="status">No instincts picked.</p>';
}
$('#instPick').addEventListener('click',e=>{ const b=e.target.closest('[data-in]'); if(!b) return; const id=b.dataset.in; INST=INST.includes(id)?INST.filter(x=>x!==id):INST.concat(id); try{ localStorage.setItem('ws_inst',JSON.stringify(INST)); }catch(e){} renderInst(); });
function syncLevels(){ const sel=document.querySelector('#skForm select[data-f="levels"]'); if(sel) sel.value=String(W.levels); }
function renderTierBar(){
  const L=W.levels||4; if(tier>=L) tier=L-1;
  renderTierBtns=()=>{ $('#tiers').querySelectorAll('[data-t]').forEach(b=>{ const i=+b.dataset.t, n=tierName(W,i); b.title=n?tierLabel(W,i):''; b.innerHTML='T'+(i+1)+(n?' <small>'+esc(n)+'</small>':''); }); };
  $('#tiers').innerHTML=Array.from({length:L},(_,i)=>`<button data-t="${i}" aria-pressed="${i===tier}">T${i+1}</button>`).join('')+(L<4&&W.type!=='combo'?`<button data-addt="1" title="Add level T${L+1}, starting as a copy of T${L}">+ Add T${L+1}</button>`:'')+(L>1?`<button data-delt="1" title="Hide level T${L}" aria-label="Remove level T${L}">− T${L}</button>`:'');
  $('#tierTitle').textContent=W.type==='combo'?'Combo pieces (one level; every skill using this combo follows it)':`Level T${tier+1} of ${L} · pieces`;
  $('#tierText').value=W.text[tier]||'';
  $('#tierText').parentElement.hidden=false;
  $('#copyPrev').hidden=tier===0; $('#tiers').classList.toggle('vhide',MODE==='combo'); renderTierBtns();
}
function sndOptions(sel,autoLabel){ const list=D.sounds; return (autoLabel!=null?`<option value="" ${!sel?'selected':''}>${esc(autoLabel)}</option>`:'')+`<option value="none" ${sel==='none'?'selected':''}>None</option>`+
  list.map(x=>`<option value="${x.id}" ${sel===x.id?'selected':''}>${x.id} · ${esc(x.name)}</option>`).join(''); }
const sndName=id=>{ const x=SNDS[id]; return x?x.id+' · '+x.name:'none'; };
function paramField(L,k,path){
  if(k==='then') return `<label>After orbit<select data-path="${path}" data-k="then">${Object.entries(THEN).map(([x,l])=>`<option value="${x}" ${(L.then||'')===x?'selected':''}>${l}</option>`).join('')}</select></label>`;
  if(k==='next'){ const all=NEXT_OK.includes(L.d)&&!(L.d==='ring'&&+L.still), still=['show','chop'].includes(L.d), cur=returnsOn(L)&&still?'caster':nextOn(L)||returnsOn(L)?L.next:'';   // after the other moves a piece can only return; one that never moved, only to the caster
    return `<label>${SELS.next[0]}<select data-path="${path}" data-k="next">${selEntries('next').filter(([x])=>all||!x||(RETURNS.includes(x)&&!(still&&x==='start'))).map(([x,l])=>`<option value="${x}" ${cur===x?'selected':''}>${l}</option>`).join('')}</select></label>`; }
  if(k==='ptype') return `<label>Damage type<select data-path="${path}" data-k="ptype">${typeOptions(L.ptype||'',['','Skill type ('+typeName(skillDtype(W))+')'])}</select></label>`;
  if(k==='dmg'){ const au=resolveDmg(Object.assign({},L,{dmg:'auto',imp:''}),path.includes('.hit.')), byCat=!!(PDMG[L.p]&&PDK.some(x=>PDMG[L.p][x]!=null&&PDMG[L.p][x]!=='')); return `<label>Damage<select data-path="${path}" data-k="dmg">${Object.entries(SELS.dmg[1]).map(([x,l])=>`<option value="${x}" ${(['single','aoe','heal','buff'].includes(L.dmg)?L.dmg:'auto')===x?'selected':''}>${x==='auto'?(byCat?'Catalogue: ':'Auto: ')+dmgLabel(au):l}</option>`).join('')}</select></label>`; }
  if(k==='from'||k==='to'){ const child=path.includes('.hit.'), lab=k==='from'?(CENTRED.includes(L.d)?'Centred on':'Starts from'):(PLACED.includes(L.d)?'Placed on':L.d==='dash'?'Dashes to':'Aims at'), drop=child&&isDrop(L), def=drop?(FLIERS.includes(L.d)?'target':'where the piece above is'):child?'where the parent hit':(k==='from'?'caster':'target');
    return `<label>${lab}<select data-path="${path}" data-k="${k}">${selEntries(k).map(([x,l])=>`<option value="${x}" ${(L[k]||'')===x?'selected':''}>${x?l:'Default ('+def+')'}</option>`).join('')}</select></label>`; }
  if(k==='yaw'&&(!(L.p&&AT[L.p]&&AT[L.p].dax)||+L.fixed)) return '';
  if((k==='tintS'||k==='tintW')&&(!L.tint||L.tintM==='bw')) return '';
  if(k==='tintT'&&L.tintM!=='bw') return '';
  if(k==='tint'&&L.tintM==='bw') return '';
  if(k==='chopAt') return `<label>The spot is where<select data-path="${path}" data-k="chopAt"><option value="" ${L.chopAt==='handle'?'':'selected'}>the tip lands (the handle is set back)</option><option value="handle" ${L.chopAt==='handle'?'selected':''}>the handle is held (it swings out from there)</option></select></label>`;
  if(k==='handle') return `<label>The handle is at the picture's<select data-path="${path}" data-k="handle">${[['','Automatic (left, or bottom for a tall piece)'],['left','Left end'],['right','Right end'],['bottom','Bottom end'],['top','Top end']].map(([x,l])=>`<option value="${x}" ${(L.handle||'')===x?'selected':''}>${l}</option>`).join('')}</select></label>`;
  if((k==='ghostGap'||k==='ghostA0'||k==='ghostA1')&&!(+L.ghost>0)) return '';
  if(k==='tintM') return `<label>Colour style<select data-path="${path}" data-k="tintM"><option value="" ${L.tintM==='bw'?'':'selected'}>Colour (keeps shading)</option><option value="bw" ${L.tintM==='bw'?'selected':''}>Black and white only</option></select></label>`;
  if(k==='tint'){ const v=L.tint||'', known=v in TINT_PRESETS; return `<label>Colour<span class="row" style="gap:4px"><select data-path="${path}" data-k="tint" style="flex:1">${Object.entries(TINT_PRESETS).map(([x,l])=>`<option value="${x}" ${v===x?'selected':''}>${l}</option>`).join('')}${known?'':`<option value="${esc(v)}" selected>Custom ${esc(v)}</option>`}</select><input type="color" data-path="${path}" data-k="tint" value="${v||'#5ab4ff'}" title="Pick any colour" style="width:40px;min-width:40px;padding:2px"></span></label>`; }
  if(SELS[k]) return `<label>${SELS[k][0]}<select data-path="${path}" data-k="${k}">${selEntries(k).map(([x,l])=>`<option value="${x}" ${String(L[k]??'')===x||(L[k]==null&&!(''in SELS[k][1])&&selEntries(k)[0][0]===x)?'selected':''}>${l}</option>`).join('')}</select></label>`;
  if(CKS[k]) return `<label class="ck"><input type="checkbox" data-path="${path}" data-k="${k}" ${(k==='stick'?(L.stick!=null&&L.stick!==''?+L.stick:FOLLOW_DEF[L.d]):k==='pass'?resolveDmg(L,false).pass:L[k])?'checked':''}>${CKS[k]}</label>`;
  if(k==='hitT') return `<label>Impact at ms<input type="number" inputmode="decimal" data-path="${path}" data-k="hitT" value="${esc(L.hitT??'')}" min="0" max="10000" step="10" placeholder="end: ${Math.round(lenMs(L.p))}"></label>`;
  if(k==='areaR'||k==='touchR'){ const sc=+v(L,'s')||1, auto=Math.round(k==='areaR'?areaOf(L.p,sc,L.rot):touchOf(L.p,sc)), val=k==='touchR'?(+L.touchR||''):(L.areaR??''); return `<label>${k==='areaR'?'Area radius px':'Touch radius px'}<input type="number" inputmode="decimal" data-path="${path}" data-k="${k}" value="${esc(val)}" min="0" max="600" step="5" placeholder="art: ${auto}" title="Empty = measured from the art × scale (${auto} px)"></label>`; }
  let [lab,def,mn,mx,st]=PRM[k]; if(k==='r'&&L.d==='ring'){ def=L.still?110:300; lab=L.still?'Radius px':+L.inward?'Circle radius px (where they appear)':'Distance px'; }
  if(L.d==='ring'&&k==='inner'){ if(L.still) return ''; lab=+L.inward?'Stops this far from the centre px (0 = they meet)':'Starts this far from the centre px'; def=0; }
  if(L.d==='ring'&&k==='spin'){ if(L.still) return ''; lab='Spiral: turn while moving, rad/s (0 = straight, negative = the other way)'; def=0; }
  if(L.d==='ring'&&k==='inward'&&L.still) return '';
  if(k==='r'&&L.d==='orbit'){ lab=(L.inner!=null&&L.inner!=='')?'Radius px (set by distance)':'Radius px (to piece centre)'; } if(k==='inner'){ lab='Distance to centre px (near end; blank = use radius)'; }
  if(k==='r'&&L.d==='scatter'){ def=160; lab='Circle radius px'; } if(k==='r'&&L.d==='appear'){ def=180; lab='Area radius px'; } if(k==='dy'&&L.d==='overhead') lab='Height offset px'; if(k==='hold'&&(L.d==='ring'||L.d==='scatter')){ def=0; lab='Wait at centre ms'; } if(k==='chain'&&L.d==='chain'){ def=2; lab='Number of jumps'; } if(k==='n'&&L.d==='wall'){ def=5; lab='Pieces in the wall'; } if(k==='imp'||k==='every'){ const R0=resolveDmg(Object.assign({},L,{[k]:''}),path.includes('.hit.')); def=k==='imp'?R0.x:R0.every; } if(k==='tick'&&GHIT[L.p]&&GHIT[L.p].iv&&GHIT[L.p].rule.startsWith('repeat')) def=GHIT[L.p].iv; if(k==='hitsMax'&&GHIT[L.p]&&GHIT[L.p].rule.startsWith('repeat')) def=GHIT[L.p].hits; return `<label>${lab}<input type="number" inputmode="decimal" data-path="${path}" data-k="${k}" value="${esc(L[k]??def)}" min="${mn}" max="${mx}" step="${st}"></label>`;
}
function catText(d){ if(!d) return ''; const t=[]; if(d.dmg) t.push(d.dmg==='aoe'?'AoE':'single target'); if(d.imp!=null&&d.imp!=='') t.push(+d.imp===0?'no damage':d.imp+' impact'+(+d.imp>1?'s':'')); if(d.every) t.push('every '+d.every+' ms'); if(d.pass!=null&&d.pass!=='') t.push(+d.pass?'pass through':'vanishes on hit'); if(d.areaR) t.push('area '+d.areaR+' px'); if(d.touchR) t.push('touch '+d.touchR+' px'); if(d.ptype) t.push(typeName(d.ptype)); if(d.share!=null&&d.share!==''&&+d.imp!==0) t.push('share '+d.share+'%'); return t.join(', '); }
function catHint(L,path){ const d=PDMG[L.p]; if(!d||isRide(L)) return ''; const txt=catText(d); if(!txt) return ''; const over=PDK.filter(k=>d[k]!=null&&d[k]!==''&&L[k]!=null&&L[k]!==''&&!(k==='dmg'&&L[k]==='auto'));
  return `<p class="hint" style="margin:6px 0 0">Catalogue damage for ${esc(L.p)}: ${esc(txt)}.${over.length?` This piece overrides: ${esc(over.join(', '))}. <button type="button" class="btn sm" data-act="usecat" data-path="${path}" style="min-height:30px">Use catalogue values</button>`:' Used here.'}</p>`; }
// plain words for what can happen at each impact, shown above a layer's impact pieces once any of them has a chance or a group
function hitOdds(hs){ hs=hs.filter(h=>!isDrop(h)&&!isRide(h)); if(!hs.some(h=>hitPct(h)<100||(h.hGrp||'').trim())) return ''; const nm=h=>{ const n=(EDITS[h.p]&&EDITS[h.p].name)||(CAT[h.p]&&CAT[h.p].name)||''; return esc(n?n+' ('+h.p+')':h.p); }, G={}, solo=[];
  hs.forEach(h=>{ const g=(h.hGrp||'').trim(); if(g) (G[g]||(G[g]=[])).push(h); else solo.push(h); });
  const parts=solo.map(h=>`${nm(h)} ${hitPct(h)}%`);
  for(const [g,ms] of Object.entries(G)){ const tot=ms.reduce((a,h)=>a+hitPct(h),0), k=tot>100?100/tot:1;
    parts.push(`one of group “${esc(g)}”: ${ms.map(h=>`${nm(h)} ${+(hitPct(h)*k).toFixed(1)}%`).join(', ')}${tot<100?`, none ${+(100-tot).toFixed(1)}%`:''}${tot>100?' (shares add up to '+tot+'%, scaled to 100)':''}`); }
  return parts.join(' · ')+'.'; }
function comboName(id){ const k=SKILLS[id]||(W&&W.id===id?W:null); return k?k.name:id; }
function layerHtml(L,path,depth){
  let CB=null; if(L.combo){ syncCombos(); const cl=comboLayers(L.combo)||[{d:'show'}], root=cl[0]; CB={id:L.combo,name:comboName(L.combo),rootHit:(root.hit||[]).length,more:cl.length-1}; L=Object.assign({},root,L,{hit:L.hit||[]}); delete L.combo; }
  const c=CAT[L.p], d=DEL[L.d]||DEL.show, nm=(EDITS[L.p]?.name)||(CAT[L.p]?.name)||'';
  let h=`<div class="layer${depth?' hit':''}" data-lp="${path}"><div class="lh">
    <canvas width="144" height="112" data-thumb="${esc(L.d==='summon'&&(L.ally||L.beastId)?'look:'+beastCfg(allyUnitDoc(L)||{}).p:(L.p||''))}" data-rot="${esc(L.rot||'')}" data-mir="${esc(L.mirror||'')}" data-tint="${esc(tintStr(tintOf(L.d==='summon'&&(L.ally||L.beastId)?allyTintSrc(L,beastCfg(allyUnitDoc(L)||{})):L)))}"></canvas>
    ${CB?`<div class="lt"><b>${depth?'':'#'+(+path.split('.')[0]+1)+' · '}Combo · ${esc(CB.name)}</b><span>Old link to a combo: ${esc(L.p||'')}${CB.rootHit?' with '+CB.rootHit+' hit piece'+(CB.rootHit>1?'s':''):''}${CB.more?' and '+CB.more+' more layer'+(CB.more>1?'s':''):''}. Make it a copy to edit it here.</span></div>
    <button class="btn sm" data-act="editcombo" data-cid="${esc(CB.id)}" data-path="${path}">Edit combo</button>
    <button class="btn sm" data-act="unlink" data-path="${path}" title="Copy the combo's pieces into this skill so they can be changed here">Make a copy</button>`
    :L.d==='summon'&&(L.ally||L.beastId)?(()=>{ const U=allyUnitDoc(L); return `<div class="lt"><b>${depth?'':'#'+(+path.split('.')[0]+1)+' · '}Beast · ${U?esc(U.name||''):'(missing)'}${L.ally&&L.ally.from?' <span class="status">from preset '+esc(L.ally.from)+'</span>':''}</b><span>${U?esc(unitLine(U)):'This beast is missing.'}</span></div>${U&&pieceOfLook(beastCfg(U).p)?`<button class="btn sm" data-act="aspiece" data-path="${path}" title="No HP or MP: it runs in, strikes and leaves, like the other pieces">Use as a piece</button>`:''}`; })()
    :`<div class="lt"><b>${depth?'':'#'+(+path.split('.')[0]+1)+' · '}${esc(L.p||'no piece')}${nm?' · '+esc(nm):''}</b><span>${esc(c?(EDITS[L.p]?.desc||c.desc):'Pick a piece')}</span></div>
    <button class="btn sm" data-act="prev" data-path="${path}" aria-label="Previous similar piece" title="Previous similar piece">‹</button>
    <button class="btn sm" data-act="pick" data-path="${path}">Change piece</button>
    <button class="btn sm" data-act="next" data-path="${path}" aria-label="Next similar piece" title="Next similar piece">›</button>
    ${depth||W.type==='combo'?'':`<button class="btn sm" data-act="mkcombo" data-path="${path}" title="Save this piece and its hit pieces as a combo you can reuse">Make combo</button>`}`}
    <button class="btn sm" data-act="up" data-path="${path}" aria-label="Move up">↑</button>
    <button class="btn sm" data-act="down" data-path="${path}" aria-label="Move down">↓</button>
    <button class="btn sm" data-act="dup" data-path="${path}">Copy</button>
    <button class="btn sm" data-act="del" data-path="${path}">Remove</button></div>
    ${depth?`<div class="params hitch"><label>When it plays<select data-path="${path}" data-k="when">${[['','At each impact'],['every','Every … ms'],['with','Moves along']].map(([x,l])=>`<option value="${x}" ${(L.when||'')===x?'selected':''}>${l}</option>`).join('')}</select></label>
      ${isRide(L)?paramField(L,'ldx',path)+paramField(L,'ldy',path):`${isDrop(L)?paramField(L,'evMs',path):''}<label title="Chance that this piece happens each time">Chance ${isDrop(L)?'each time':'on each impact'} %<input type="number" min="0" max="100" step="1" data-path="${path}" data-k="hPct" value="${L.hPct??''}" placeholder="100"></label>
      ${isDrop(L)?'':`<label title="Impact pieces with the same group name are exclusive: at most one of them happens at each impact">Exclusive group<input type="text" maxlength="20" data-path="${path}" data-k="hGrp" value="${esc(L.hGrp||'')}" placeholder="none: rolls on its own"></label>`}`}</div>
      ${isRide(L)?'<p class="hint" style="margin:4px 0 0">It moves with the piece above and is only seen. To make it hit, add a piece to it that plays every … ms.</p>':isDrop(L)?'<p class="hint" style="margin:4px 0 0">It plays where the piece above is, again and again while that one moves. The first one comes after that time, so a flight shorter than that drops none. Its damage is set in its own Effect on impact.</p>':''}`:''}
    ${(()=>{ const tb=LTAB.get(path)||'look'; return `<div class="ltabs" role="tablist"><button type="button" role="tab" data-ltab="look" data-path="${path}" aria-selected="${tb==='look'}">Look and motion</button><button type="button" role="tab" data-ltab="fx" data-path="${path}" aria-selected="${tb==='fx'}">Effect on impact · ${esc(effectSummary(L,depth>0))}</button></div>`; })()}
    <div class="ltp" data-tabp="look" ${(LTAB.get(path)||'look')==='look'?'':'hidden'}>
    <div class="params"><label${isRide(L)?' style="display:none"':''}>${isDrop(L)?'How it plays':depth?'When it lands':'How it appears'}<select data-path="${path}" data-k="d">${[['show',DEL.show],...Object.entries(DEL).filter(([x])=>x!=='show')].filter(([x])=>!OLDMOVES.includes(x)||L.d===x).map(([x,o])=>`<option value="${x}" ${L.d===x?'selected':''}>${o.label}</option>`).join('')}</select></label>
    ${depth||!(+L.leash>0)?'':`<p class="status" style="grid-column:1/-1;margin:0">Rides along with layer #${+L.leash}: its move is copied, so this layer's own move settings are ignored.</p>`}
    ${(()=>{ const keys=d.p.filter(k=>!(L.d==='summon'&&L.ally&&TINTK.includes(k))&&((L.ally||L.beastId)?!['bites','biteGap','sumMax','bspd'].includes(k):!['uStr','us0','us1','us2','us3','usLv'].includes(k))&&(depth?!['leash','ldx','ldy'].includes(k):k!=='leash'||+L.leash>0)&&(!(depth?isRide(L):+L.leash>0)||LEASHED.includes(k))&&(!isDrop(L)||!['from','fromAt'].includes(k))&&((k!=='ldx'&&k!=='ldy')||+L.leash>0)&&(!['amp','waves'].includes(k)||(L.shape&&L.shape!=='line'))&&(k!=='waves'||L.shape!=='arc')&&(k!=='flipSpd'||L.flip)&&(k!=='flinchS'||+L.flinch>0)&&(!['share','areaR','every','pass','touchR','ptype','flinch','flinchS'].includes(k)||((R=>k==='areaR'?(R.x>0&&R.type==='aoe'):k==='pass'?(R.x>0&&R.type==='single'):k==='every'?R.x>1:R.x>0)(resolveDmg(L,depth>0))))&&(k!=='nMax'||L.rndN)&&(k!=='to'||!((L.d==='orbit'&&!L.then)||(L.d==='ring'&&L.still)))&&(k!=='hitT'||(L.hit&&L.hit.length))&&(k!=='face'||TURNS[L.d]||L.turn)&&(k!=='wait'||L.d==='chain'||+L.chain>0)&&(k!=='r'||L.d!=='appear'||(L.zone==='caster'||L.zone==='target'))&&(L.d!=='show'||((k!=='r'||L.arr==='circle')&&(k!=='dur'||L.life==='dur')&&(k!=='lag'||L.att==='lag')&&(k!=='stag'||L.to==='eachE'||L.to==='eachA')))&&(k!=='stag'||L.d==='show'||L.to==='eachE'||L.to==='eachA'||L.from==='eachE'||L.from==='eachA')&&(!['chaseD','chaseR'].includes(k)||L.chase!=='no')&&(!['chase','chaseD','chaseR'].includes(k)||L.d!=='fan'||L.converge)&&(!['chase','chaseD','chaseR'].includes(k)||L.d!=='orbit'||L.then)&&(k!=='next'||!(L.d==='show'&&L.life==='end'))&&(!['nextWait','nextSpd'].includes(k)||nextOn(L)||returnsOn(L))&&(!['nextCurve','nextHit1'].includes(k)||nextOn(L))&&(k!=='nextCurve'||L.next!=='conv')&&(k!=='repGap'||+L.rep>1)&&(k!=='sw'||switchOk(L))&&(k!=='fromAt'||L.from!=='spot')&&(k!=='toAt'||L.to!=='spot')); LKEYS.set(path,keys.filter(k=>EFFECT_KEYS.includes(k))); return groupedParams(L,keys.filter(k=>!EFFECT_KEYS.includes(k)).map(k=>[k,paramField(L,k,path)]),path); })()}
    <label>Sound<select data-path="${path}" data-k="snd">${sndOptions(L.snd||'','Auto: '+sndName(pieceSnd(L.p)))}</select></label>
    <label class="ck"><button type="button" class="btn sm" data-act="hear" data-path="${path}" aria-label="Play this piece's sound">▶ Hear</button></label></div>${L.d==='summon'&&L.ally?allyLayerPanel(L,path):''}${catHint(L,path)}</div>
    <div class="ltp" data-tabp="fx" ${(LTAB.get(path)||'look')==='fx'?'':'hidden'}>${effectPanels(L,path,depth)}</div>`;
  if(d.hit){ const hs=(L.hit||[]).filter(Boolean), odds=hitOdds(hs); if(odds) h+=`<p class="hint" style="margin:8px 0 0 18px">At each impact: ${odds}</p>`;
    (L.hit||[]).forEach((hl,i)=>{ h+=layerHtml(hl,path+'.hit.'+i,depth+1); });
    const ride=isRide(L)||(!depth&&+L.leash>0); h+=`<div class="${depth?'':'hit'}" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px 0">${L.d==='summon'?'':`<button class="btn sm" data-act="addevery" data-path="${path}" style="margin-right:6px" title="Plays again and again where this piece is, while it moves">+ Every … ms, add a piece</button><button class="btn sm" data-act="addwith" data-path="${path}" style="margin-right:6px" title="Moves with this piece, a little beside it">+ Moves along, add a piece</button>`}${ride?'':`<button class="btn sm" data-act="addhitcombo" data-path="${path}" style="margin-right:6px">+ Combo on hit</button><button class="btn sm" data-act="addhitbeast" data-path="${path}" style="margin-right:6px" title="A beast is summoned when this piece hits">+ Beast on hit</button><button class="btn sm" data-act="addhit" data-path="${path}">${['fly','home','fan','sky','dash','orbit','ring','scatter','appear','overhead','chain','pierce'].includes(L.d)&&!(L.d==='ring'&&L.still)?'+ On hit, add a piece':'+ Impact: add a piece'}</button>`}</div>`; }
  return h+'</div>';
}
// ---------- a piece's two tabs: look and motion / effect on impact ----------
const LTAB=new Map(), LKEYS=new Map(), EFFECT_KEYS=['dmg','imp','every','share','ptype','areaR','flinch','flinchS'];
function effectSummary(L,child){ if(isRide(L)||+L.leash>0) return 'only seen'; const R=resolveDmg(L,child), p=[]; if(R.x>0&&!R.noDmg) p.push('damage'); const FR=resolveFriend(L); if(FR) p.push((FR.single?'single ':'area ')+(FR.share>0?'heal':'buff')+((FR.buffs||[]).length?' ×'+FR.buffs.length:''));
  { const DB=layerDebuffs(L,R,W&&skillDtype(W)); if(DB.length) p.push(+L.dbOn===1&&(L.debuffs||[]).length?'debuff ×'+DB.length:'debuff: '+(DB.some(b=>b.stat==='poison')?'poison + ':'')+pieceKinds(L.p).map(k=>(DKINDS[k]||{}).name).join(' → ')); } return p.length?p.join(', '):'none'; }
function listRows(L,path,list,foe){ const B=L[list]||[], opt=(o,v)=>Object.entries(o).map(([k,l])=>`<option value="${k}" ${v===k?'selected':''}>${esc(l)}</option>`).join('');
  return B.map((b,i)=>`<div class="params bfrow"><label>Stat<select data-lpath="${path}" data-ll="${list}" data-li="${i}" data-lk="stat">${opt(BSTATS,b.stat||'move')}</select></label>
    ${b.stat==='res'?`<label>Resistance<select data-lpath="${path}" data-ll="${list}" data-li="${i}" data-lk="type">${opt(Object.assign({all:'All'},Object.fromEntries(RES.map(r=>[r[0],r[1]]))),b.type||'all')}</select></label>`:''}
    ${foe&&dbKind(b.stat,b.type)?`<span class="hint" style="align-self:center">T1/T2/T3/T4: ${esc(dbText(b))}</span>`:`${BSTATUS[b.stat]&&b.stat!=='pull'?'':`<label>${b.stat==='res'?'Points':b.stat==='frost'?'Cut %':b.stat==='poison'?'Total %':b.stat==='pull'?'Strength':'Value %'} (${b.stat==='frost'?'heal and regen':b.stat==='poison'?'of the hit, over the seconds':b.stat==='pull'?'px/s drawn in; moving in +%, out −%':foe?'− lowers':'+ raises'})<input type="number" step="1" data-lpath="${path}" data-ll="${list}" data-li="${i}" data-lk="val" value="${esc(b.val??'')}"></label>`}
    <label>Seconds<input type="number" min="0.1" step="0.5" data-lpath="${path}" data-ll="${list}" data-li="${i}" data-lk="secs" value="${esc(b.secs??5)}"></label>`}
    <label>Chance %<input type="number" min="0" max="100" step="5" data-lpath="${path}" data-ll="${list}" data-li="${i}" data-lk="chance" value="${esc(b.chance??100)}"></label>
    <label class="ck"><button type="button" class="btn sm" data-ldel="${i}" data-lpath="${path}" data-ll="${list}">Remove</button></label></div>`).join('')
    +`<button type="button" class="btn sm" data-ladd="${list}" data-lpath="${path}" style="margin-top:6px">+ Add ${foe?'debuff':'buff'}</button>`; }
function effectPanels(L,path,depth){ if(isRide(L)||(!depth&&+L.leash>0)) return '<p class="hint" style="margin:6px 0">A piece that moves along is only seen. To make it hit, add a piece to it that plays every … ms.</p>'; const dmgOn=L.dmg!=='none'&&L.dmg!=='heal'&&L.dmg!=='buff', keys=LKEYS.get(path)||[], R0=resolveDmg(L,depth>0), dbList=layerDebuffs(L,R0,skillDtype(W)), hasPoi=dbList.some(b=>b.stat==='poison'), dbOn=dbList.length>0, own=+L.dbOn===1&&(L.debuffs||[]).length, dk=DKINDS[pieceDkind(L.p)]||DKINDS.flinch, rot=pieceKinds(L.p), cat=CAT[L.p]||{};
  const head=(k,on,title,sub)=>`<label class="fxhead"><input type="checkbox" data-lon="${k}" data-lpath="${path}" ${on?'checked':''}><b>${title}</b><span class="hint">${sub}</span></label>`;
  return `<div class="fxp${dmgOn?'':' off'}">${head('dmg',dmgOn,'Damage','to enemies it hits')}${dmgOn?`<div class="params">${keys.map(k=>paramField(L,k,path)).join('')}</div>`:''}</div>
  <div class="fxp${+L.fOn?'':' off'}">${head('fOn',+L.fOn,'Buff','heal and buffs for the hero and allies it reaches')}${+L.fOn?`<div class="params">
    <label style="grid-column:span 2">Reaches<select data-path="${path}" data-k="ftype"><option value="" ${L.ftype!=='single'?'selected':''}>Every friend in its area</option><option value="single" ${L.ftype==='single'?'selected':''}>One friend (the one it is on or touches, else the nearest)</option></select></label>
    <label>Heal, % of a hit (0 = none)<input type="number" min="0" step="5" data-path="${path}" data-k="heal" value="${esc(L.heal??'')}" placeholder="0"></label>
    <label>Heals / buffs given<input type="number" min="1" step="1" data-path="${path}" data-k="fimp" value="${esc(L.fimp??'')}" placeholder="1"></label>
    <label>ms between<input type="number" min="0" step="50" data-path="${path}" data-k="fevery" value="${esc(L.fevery??'')}" placeholder="300"></label>
    <label>${L.ftype==='single'?'Reach':'Area radius'} px<input type="number" min="0" step="5" data-path="${path}" data-k="fareaR" value="${esc(L.fareaR??'')}" placeholder="auto"></label></div>${listRows(L,path,'fbuffs',false)}`:''}</div>
  <div class="fxp${dbOn?'':' off'}">${head('dbOn',dbOn,'Debuff','on enemies it hits (with or without damage)')}${dbOn?(own?listRows(L,path,'debuffs',true)
      :`${hasPoi?`<p class="hint" style="margin:6px 0">This skill deals poison damage: each hit also <b>poisons</b> — ${esc(dbText(POISON_DEF))}.</p>`:''}${rot.length>1?`<p class="hint" style="margin:6px 0">Default for this piece: <b>${esc(rot.map(k=>(DKINDS[k]||{}).name).join(' → '))}</b>, one per impact in turn (its elements: ${esc(pieceElems(L.p).join(', '))}), ${pieceChance()} % chance each impact (T1/T2/T3/T4).</p>`
        :`<p class="hint" style="margin:6px 0">Default for this piece: <b>${esc(dk.name)}</b> (${esc(pieceElems(L.p)[0]||dk.el)}) — ${esc(dk.list.map(b=>dbText(b)).join(', '))}, ${pieceChance()} % chance (T1/T2/T3/T4).</p>`}<button type="button" class="btn sm" data-dbcustom="1" data-lpath="${path}">Change it for this layer</button>`)
    :(L.dbOn==null&&!dmgOn?`<p class="hint" style="margin:6px 0">Turns on by itself when this piece deals damage: ${esc(dk.name)}, ${pieceChance()} % chance (T1/T2/T3/T4).</p>`:'')}</div>
  <p class="hint" style="margin:6px 0 0">When and where the impact happens (on touch, at the end, pass through) is set in Look and motion. Statuses such as poison or frost, and buffs given when the skill is cast, are in the skill's "Status effects, buffs and debuffs".</p>`; }
$('#layers').addEventListener('click',e=>{ const sm=e.target.closest('details.fgrp>summary'); if(!sm) return; const d=sm.parentElement, g=d.dataset.fg, now=!d.open;   // only a click by the user is remembered
  FGOPEN[g]=now; try{ localStorage.setItem('ws_fgopen',JSON.stringify(FGOPEN)); }catch(_){}
  document.querySelectorAll('#layers details.fgrp[data-fg="'+g+'"]').forEach(x=>{ if(x!==d) x.open=now; }); },true);
$('#layers').addEventListener('click',e=>{ const fa=e.target.closest('[data-fgall]'); if(fa){ const on=fa.dataset.fgall==='1'; FGROUPS.forEach(([g])=>FGOPEN[g]=on); FGOPEN.more=on; try{ localStorage.setItem('ws_fgopen',JSON.stringify(FGOPEN)); }catch(_){}
    document.querySelectorAll('#layers details.fgrp').forEach(x=>{ x.open=on; }); return; }
  const cu=e.target.closest('[data-dbcustom]'); if(cu&&W){ pushUndo(); const o=getRef(cu.dataset.lpath).obj; o.dbOn=1; o.debuffs=layerDebuffs(Object.assign({},o,{dbOn:1,debuffs:[]}),resolveDmg(o,cu.dataset.lpath.includes('.')),skillDtype(W)).map(b=>{ const c=Object.assign({},b); delete c.g; delete c.dk; return c; }); LTAB.set(cu.dataset.lpath,'fx'); changed(true); return; }
  const t=e.target.closest('[data-ltab]'); if(t){ LTAB.set(t.dataset.path,t.dataset.ltab); const card=t.closest('.layer'); card.querySelectorAll(':scope > .ltabs [data-ltab]').forEach(b=>b.setAttribute('aria-selected',b===t)); card.querySelectorAll(':scope > .ltp').forEach(p=>p.hidden=p.dataset.tabp!==t.dataset.ltab); return; }
  const a=e.target.closest('[data-ladd],[data-ldel]'); if(!a||!W) return; pushUndo(); const o=getRef(a.dataset.lpath).obj, ln=a.dataset.ladd||a.dataset.ll;
  o[ln]=o[ln]||[]; if(a.dataset.ladd) o[ln].push(ln==='debuffs'?{stat:'move',val:-20,secs:5,chance:100}:{stat:'dmg',val:20,secs:5,chance:100}); else o[ln].splice(+a.dataset.ldel,1);
  LTAB.set(a.dataset.lpath,'fx'); changed(true); });
$('#layers').addEventListener('change',e=>{ const el=e.target; if(!W) return;
  if(el.dataset.lon){ pushUndo(); const o=getRef(el.dataset.lpath).obj, k=el.dataset.lon; LTAB.set(el.dataset.lpath,'fx');
    if(k==='dmg'){ if(el.checked){ o.dmg=o._dmg&&o._dmg!=='none'?o._dmg:'auto'; delete o._dmg; } else { o._dmg=o.dmg||'auto'; o.dmg='none'; } }
    else { o[k]=el.checked?1:0; }
    changed(true); return; }
  if(el.dataset.lk){ pushUndo(); const o=getRef(el.dataset.lpath).obj, b=(o[el.dataset.ll]||[])[+el.dataset.li]; if(!b) return; const k=el.dataset.lk;
    b[k]=(k==='stat'||k==='type')?el.value:(el.value===''?'':+el.value); if(k==='stat'&&el.value!=='res') delete b.type; if(k==='stat'&&BDEFVAL[el.value]!=null) b.val=(el.dataset.ll==='debuffs'&&el.value!=='frost'&&el.value!=='poison'?-1:1)*BDEFVAL[el.value]; if(k==='stat'&&el.value==='poison'){ b.secs=6; b.chance=100; } if(k==='stat'&&BSTATUS[el.value]&&el.value!=='frost'&&el.value!=='poison'){ b.val=1; b.secs=el.value==='root'?2:el.value==='paralyze'?1:0.33; } LTAB.set(el.dataset.lpath,'fx'); changed(k==='stat'||k==='type'); } });
function renderLayers(){
  setTimeout(renderDmg,0);
  const ls=curLayers();
  $('#layers').innerHTML=ls.length?ls.map((L,i)=>layerHtml(L,String(i),0)).join(''):emptyLevel();
  thumbs();
}
let THUMBS=[];
function thumbs(){ THUMBS=[...document.querySelectorAll('canvas[data-thumb]')].filter(c=>c.dataset.thumb); THUMBS.forEach(c=>{ if(!/^(ally|look):/.test(c.dataset.thumb)) img(c.dataset.thumb); }); }
function getRef(path){ return getRefIn(curLayers(),path); }
function similar(id){ const c=CAT[id]; if(!c) return []; const k=(EDITS[id]?.kind)||c.kind;
  return D.cat.filter(p=>{const e=EDITS[p.id]||{}; return e.use!=='no'&&p.colour===c.colour&&((e.kind||p.kind)===k);}).map(p=>p.id); }
function getRefIn(arr0,path){ const parts=path.split('.'); let arr=arr0, obj=null, parent=arr, idx=+parts[0]; obj=arr[idx];
  for(let i=1;i<parts.length&&obj;i++){ const p=parts[i]; if(p==='hit'){ parent=obj.hit; idx=+parts[++i]; obj=parent[idx]; } else { parent=obj; idx=p; obj=obj[p]=obj[p]||{}; } } return {obj,parent,idx}; }
let replayT=0;
// ---------- Beast skills in the builder ----------
// every look an ally can have, and every skill it can borrow
// the look filter of the Allies page: the game's animals count as beasts, its people as NPCs
function lookGroup(p){ const c=CASTERS[p]; return c&&c.world?(c.cat==='beast'||c.cat==='special'?'beast':'npc'):unitKind(p); }
function unitLooks(){ const b=Object.keys(AT).filter(id=>AT[id].bd&&!AT[id].one&&CAT[id]).sort().map(id=>[id,'Beast · '+(CAT[id].name||'')]);
  return [...b,...Object.values(ENEMIES).map(c=>[c.id,'NPC · '+c.name]),...Object.values(CASTERS).map(c=>[c.id,(c.world?WORLD.CAT[c.cat]:'Hero')+' · '+c.name])]; }
function lookOptions(cur){ return unitLooks().map(([id,n])=>`<option value="${id}" ${cur===id?'selected':''}>${id} · ${esc(n)}</option>`).join(''); }
function slotOptions(cur){ const ks=Object.values(SKILLS).filter(k=>k.type!=='beast').sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  return `<option value="" ${!cur?'selected':''}>(empty)</option><option value="@owner" ${cur==='@owner'?'selected':''}>Owner's skill (this slot's number)</option>${cur==='@own'?'<option value="@own" selected>Its own T1–T4 pieces</option>':''}`+ks.map(k=>`<option value="${esc(k.id)}" ${cur===k.id?'selected':''}>${esc(k.id)} · ${esc(k.name||'')}${k.type==='combo'?' (combo)':''}${(k.elements||[])[0]?' · '+esc(k.elements[0]):''}</option>`).join(''); }
function levelOptions(t){ return `<option value="-2" ${t===-2?'selected':''}>T1, or T2 if summoned at T3/T4</option><option value="-1" ${t===-1?'selected':''}>Summoner's level</option>`+[0,1,2,3].map(i=>`<option value="${i}" ${t===i?'selected':''}>T${i+1}</option>`).join(''); }
// 4 skill slots + the normal attack, as form rows; attr(k) gives the data attribute for slot field k (s0id, s0t…)
function slotRows(B,attr){ const sl=unitSlots(B); return `<div style="grid-column:1/-1"><b style="font-size:12px">Skills (up to 4) and the normal attack</b>
  ${[0,1,2,3].map(i=>`<div style="display:grid;grid-template-columns:22px 1fr 220px;gap:6px;align-items:center;margin:3px 0"><span class="status">${i+1}</span><select ${attr('s'+i+'id')}>${slotOptions(sl[i]&&sl[i].id)}</select><select ${attr('s'+i+'t')} ${sl[i]?'':'disabled'}>${levelOptions(sl[i]?sl[i].t:-1)}</select></div>`).join('')}
  <div style="display:grid;grid-template-columns:22px 1fr 220px;gap:6px;align-items:center;margin:6px 0 3px"><span class="status">🦷</span><select ${attr('biteId')} title="Its signature move, used whenever it is ready (every ${BITE_CD} s)">${biteOptions(B.bite&&B.bite.id)}</select><select ${attr('biteFx')} ${B.bite&&B.bite.id?'':'disabled'} title="The effect its bite gives">${fxOptions(B.bite&&B.bite.fx)}</select></div>
  <div style="display:grid;grid-template-columns:22px 1fr;gap:6px;align-items:center;margin:3px 0"><span class="status">⚔</span><select ${attr('basic')} title="Its normal attack, when no skill is ready">${basicOptions(B.basic)}</select></div>
  <div class="hint" style="margin:3px 0 0">Order: bite (when ready), then skills 1–4, else the basic attack. "Owner's skill" slots take the summoner's skills (T1, or T2 when summoned at T3/T4).</div></div>`; }
// an ally's colour settings as form fields; at(k) gives the data attribute for field k
function tintFields(B,at){ const v=B.tint||'', bw=B.tintM==='bw';
  return `${bw?'':`<label>Colour<select ${at('tint')}>${Object.entries(TINT_PRESETS).map(([x,n])=>`<option value="${x}" ${v===x?'selected':''}>${esc(n)}</option>`).join('')}${v in TINT_PRESETS?'':`<option value="${esc(v)}" selected>Custom ${esc(v)}</option>`}</select></label>
    <label>Custom colour<input type="color" ${at('tint')} value="${esc(/^#[0-9a-f]{6}$/i.test(v)?v:'#ffffff')}"></label>`}
    ${v&&!bw?`<label>Colour strength %<input type="number" min="0" max="100" step="5" ${at('tintS')} value="${esc(B.tintS??70)}"></label>`:''}<label class="ck"><input type="checkbox" ${at('tintM')} ${bw?'checked':''}> Black and white</label>`; }
// one change to an ally's colour, from form field k; false = another field. L: the summoning piece, whose old colour moves into the ally
function tintFieldSet(B,k,el,L){ if(!['tint','tintM','tintS'].includes(k)) return false;
  if(L){ const src=allyTintSrc(L,B); if(src===L) TINTK.forEach(x=>{ if(L[x]!=null) B[x]=L[x]; }); TINTK.forEach(x=>delete L[x]); }
  B[k]=k==='tintM'?(el.checked?'bw':''):k==='tint'?el.value:el.value===''?70:+el.value; return true; }
function allyLayerPanel(L,path){ const A=Object.assign({},BEAST_DEF,{skills:null},L.ally), at=k=>`data-ap="${path}" data-ak="${k}"`;
  const num=(k,l,mn,mx,st)=>`<label>${l}<input type="number" min="${mn}" max="${mx}" step="${st}" ${at(k)} value="${esc(A[k])}"></label>`;
  return `<fieldset style="border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin:10px 0"><legend><b>Beast</b> <span class="status">its stats are % of the summoner's; it stays until killed</span></legend>
   <div class="params" style="margin:0"><label>Name<input ${at('name')} value="${esc(A.name||'')}"></label><label>Look<select ${at('p')}>${lookOptions(A.p)}</select></label><label>Element<select ${at('el')}>${elementOptions(A.el||'')}</select></label>
    ${num('hp','HP %',1,1000,5)}${num('atk','Attack %',0,1000,5)}${num('def','Resistance %',0,300,5)}${num('move','Move %',10,400,5)}${num('aspd','Attack speed %',10,400,5)}${num('reach','Reach px (0 = auto)',0,400,5)}${num('max','Most at once per hero',1,10,1)}
    ${tintFields(tintOf(A)?A:Object.assign({},A,Object.fromEntries(TINTK.map(k=>[k,L[k]]))),at)}
    ${slotRows(A,at)}
    <div style="grid-column:1/-1"><b style="font-size:12px">On a normal hit</b> <span class="hint">(claw strike or basic combo; its bite and skills use their own effects)</span>
      <div style="margin:4px 0 0"><span class="hint">Debuffs on the target</span>${listRows(A.nfx||{},path+'.ally.nfx','debuffs',true)}</div>
      <div style="margin:6px 0 0"><span class="hint">Buffs on the beast itself</span>${listRows(A.nfx||{},path+'.ally.nfx','buffs',false)}</div></div>
    <div style="grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap;align-items:end"><label>Replace with a preset<select ${at('preset')}><option value="">Choose…</option>${allyList().map(P=>`<option value="${esc(P.id)}">${esc(P.id)} · ${esc(P.name||'')}</option>`).join('')}</select></label><button type="button" class="btn sm" data-apsave="${path}">Save as a new preset</button></div></div></fieldset>`; }
function biteOptions(cur){ const ks=Object.values(SKILLS).filter(k=>k.type==='combo').sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  return `<option value="" ${!cur?'selected':''}>No bite</option>`+ks.map(k=>`<option value="${esc(k.id)}" ${cur===k.id?'selected':''}>${esc(k.id)} · ${esc(k.name||'')}</option>`).join(''); }
function fxOptions(cur){ return `<option value="" ${!cur?'selected':''}>No effect</option>`+Object.entries(BITE_FX).map(([k,v])=>`<option value="${k}" ${cur===k?'selected':''}>${v.name}</option>`).join(''); }
function basicOptions(cur){ const ks=Object.values(SKILLS).filter(k=>k.type==='combo').sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  return `<option value="melee" ${!cur||cur==='melee'?'selected':''}>Basic: melee strike (claw / weapon, physical)</option>`+ks.map(k=>`<option value="${esc(k.id)}" ${cur===k.id?'selected':''}>Basic: ${esc(k.id)} · ${esc(k.name||'')}</option>`).join(''); }
// one change to an ally's bite / basic / slots, from a form field k
function unitFieldSet(B,k,v){ if(/^s\d(id|t)$/.test(k)){ B.skills=setSlot(B,k,v); return true; }
  if(k==='biteId'){ B.bite=v?{id:v,fx:(B.bite&&B.bite.fx)||''}:null; return true; } if(k==='biteFx'){ if(B.bite) B.bite=Object.assign({},B.bite,{fx:v}); return true; }
  if(k==='basic'){ B.basic=v||'melee'; return true; } return false; }
function setSlot(B,k,val){ const sl=unitSlots(B).map(x=>x&&Object.assign({},x)); const i=+k[1], f=k.slice(2);
  if(f==='id'){ sl[i]=val?{id:val,t:sl[i]?sl[i].t:(val==='@owner'?-2:0)}:null; } else if(sl[i]) sl[i].t=+val;
  return sl; }
function elementOptions(cur){ const subs=((typeof CFG!=='undefined'&&CFG&&CFG.subs)||[]).map(x=>x.id); return `<option value="" ${!cur?'selected':''}>No element</option>`+ELEMS.map(e=>`<option ${cur===e?'selected':''}>${e}</option>`).join('')+`<optgroup label="Sub types">`+subs.map(e=>`<option ${cur===e?'selected':''}>${e}</option>`).join('')+'</optgroup>'; }
function unitEl(U){ if(U&&U.el!=null&&!U.tiers) return U.el; if(U&&U.beast&&U.beast.el) return U.beast.el; return (U.subs||[])[0]||(U.elements||[])[0]||''; }
function setUnitEl(doc,e){ const S=((typeof CFG!=='undefined'&&CFG&&CFG.subs)||[]).find(x=>x.id===e); if(S){ doc.subs=[e]; doc.elements=S.parent?[S.parent]:[]; } else { doc.elements=e?[e]:[]; doc.subs=[]; } }
function skillRefOptions(cur){ const ks=Object.values(SKILLS).filter(k=>k.type!=='beast').sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  return `<option value="" ${!cur?'selected':''}>Its own T1–T4 pieces</option>`+ks.map(k=>`<option value="${esc(k.id)}" ${cur===k.id?'selected':''}>${esc(k.id)} · ${esc(k.name||'')}${k.type==='combo'?' (combo)':''}</option>`).join(''); }
function unitLine(U){ const B=beastCfg(U), lk=(unitLooks().find(x=>x[0]===B.p)||[B.p,''])[1], sl=unitSlots(B).filter(Boolean); const bt=B.bite&&B.bite.id?' · bite '+B.bite.id+(B.bite.fx&&BITE_FX[B.bite.fx]?' ('+BITE_FX[B.bite.fx].name+')':''):''; return `${unitEl(U)?unitEl(U)+' · ':''}${B.p} ${lk} · HP ${B.hp}% · atk ${B.atk}% · res ${B.def}% · move ${B.move}%${bt} · basic ${!B.basic||B.basic==='melee'?'melee':B.basic} · skills: ${sl.length?sl.map(x=>(x.id==='@own'?'own':x.id==='@owner'?'owner':x.id)+(x.t>=0?' T'+(x.t+1):'')).join(', '):'none'} · max ${B.max}`; }
function allyList(){ return Object.values(ALLY_PRESETS).sort((a,b)=>String(a.id).localeCompare(String(b.id),'en',{numeric:true})); }
function beastPanel(){ const B=beastCfg(W);
  const num=(k,l,mn,mx,st,tip)=>`<label title="${esc(tip)}">${l}<input type="number" inputmode="decimal" min="${mn}" max="${mx}" step="${st}" data-f="b.${k}" value="${esc(B[k])}"></label>`;
  return `<fieldset style="grid-column:1/-1;border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px 10px 10px;margin:6px 0 2px"><legend style="padding:0 6px">Beast: a summoned ally</legend>
    <p class="hint" style="margin:0 0 6px">Any skill or combo summons this ally with <b>+ Add piece → Allies</b>. It stays until killed. Stats are % of the summoner's. It has up to 4 skill slots: each casts one of your skills or combos at a set level (or the summoner's level), or its own T1–T4 pieces. With no skill ready it uses its normal attack. ▶ Play summons it next to your hero. All allies: the <a href="#units">Allies &amp; NPCs</a> page.</p>
    <div class="params" style="margin:0"><label>Look<select data-f="b.p">${lookOptions(B.p)}</select></label>
    ${num('hp','HP % of summoner',1,1000,5,'Its max HP: this % of the summoner\'s max HP')}${num('atk','Attack %',0,1000,5,'Its physical and magic attack: this % of the summoner\'s; its skill and bites deal damage from it')}${num('def','Resistance %',0,300,5,'Its physical and magic resistance: this % of the summoner\'s (at most 75 %)')}
    ${num('move','Move speed %',10,400,5,'Of the summoner\'s move speed')}${num('aspd','Attack speed %',10,400,5,'Of the summoner\'s attack speed (bites per second)')}${num('reach','Bite reach px',0,400,5,'0 = from its size')}${num('max','Most at once per hero',1,10,1,'A new one replaces the oldest')}${tintFields(B,k=>`data-f="b.${k}"`)}${slotRows(B,k=>`data-f="b.${k}"`)}</div></fieldset>`; }
// ▶ on a Beast skill summons that beast beside the hero (it then fights the targets with its skill and bites)
function PREVIEW_OF(layers){ if(typeof W!=='undefined'&&W&&W.type==='beast'&&layers===curLayers()&&!(typeof ARENA!=='undefined'&&ARENA.on)) return [{d:'summon',p:beastCfg(W).p,beastId:W.id}]; return layers; }
function replay(){ if(!W) return; clearTimeout(replayT); replayT=setTimeout(()=>play(curLayers()),250); }
function changed(structural){ setDirty(true); if(structural) try{ warmLayers(expandCombos(clone(curLayers()||[])),0); }catch(e){} if(structural) renderLayers(); else renderDmg(); if($('#auto').checked) replay(); }

$('#els').addEventListener('click',e=>{ if(e.target.closest('button[data-mine]')){ onlyMine=!onlyMine; selectFilter(null,null); return; } const b=e.target.closest('button[data-e]'); if(b) selectFilter(b.dataset.e,null);});
$('#subs').addEventListener('click',e=>{const b=e.target.closest('button[data-u]'); if(b) selectFilter(null,b.dataset.u);});
$('#srcSel').addEventListener('change',e=>{ SRC=e.target.value; if(MODE==='combo') CBSRC=SRC; else SKSRC=SRC; SKPAGE=0; renderSkillList(); });
$('#skq').addEventListener('input',e=>{ SKQ=e.target.value.trim(); SKPAGE=0; SKPAGE_FOR=curSkillId; renderSkillList(); });
$('#skPager').addEventListener('click',e=>{ const b=e.target.closest('[data-pg]'); if(!b) return; SKPAGE+=+b.dataset.pg; SKPAGE_FOR=curSkillId; renderSkillList(); });
$('#sklist').addEventListener('click',e=>{ if(e.target.closest('button[data-showall]')){ onlyMine=false; selectFilter('',''); return; } const b=e.target.closest('button[data-k]'); if(!b) return; if(b.dataset.k!==curSkillId) selectSkill(b.dataset.k); if(b.dataset.k===curSkillId) setLeft('arena'); });
// the left side on wide screens: the list or the arena. Picking a skill shows it in the arena
function setLeft(x){ $('#v-skills .grid').dataset.left=x; document.querySelectorAll('.lefttabs [data-left]').forEach(b=>{ const on=b.dataset.left===x; b.setAttribute('aria-selected',on); b.tabIndex=on?0:-1; }); }
$('.lefttabs').addEventListener('click',e=>{ const b=e.target.closest('[data-left]'); if(b) setLeft(b.dataset.left); });
$('.lefttabs').addEventListener('keydown',e=>{ if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight') return; const x=$('#v-skills .grid').dataset.left==='arena'?'skills':'arena'; setLeft(x); $('#lt-'+x).focus(); });
setLeft('skills'); $('#battle').open=WIDE.matches;
$('#tiers').addEventListener('click',e=>{
  if(e.target.closest('button[data-addt]')&&W){ pushUndo(); const L=W.levels||1; if(L>=4) return; W.levels=L+1; if(!W.tiers[L].length) W.tiers[L]=clone(W.tiers[L-1]); if(!W.text[L]) W.text[L]=''; tier=L; syncLevels(); changed(false); renderTierBar(); renderLayers(); play(curLayers()); return; }
  if(e.target.closest('button[data-delt]')&&W){ pushUndo(); W.levels=Math.max(1,(W.levels||1)-1); if(tier>=W.levels) tier=W.levels-1; syncLevels(); changed(false); renderTierBar(); renderLayers(); play(curLayers()); return; }
  const b=e.target.closest('button[data-t]'); if(!b) return; tier=+b.dataset.t; renderTierBar(); renderLayers(); syncCdField(); play(curLayers());});
function syncCdField(){ const i=document.querySelector('#skForm input[data-f=cd]'); if(i&&W){ i.value=cdOf(W,tier)||''; i.previousSibling&&(i.previousSibling.textContent='Cooldown s (T'+(tier+1)+')'); }
  const tb=$('#tnBox'); if(tb&&W) tb.innerHTML=tnField();   // the level name and MP fields follow the T being edited
  const mb=$('#mpBox'), mi=mb&&mb.querySelector('input'); if(mi&&W){ mb.firstChild.textContent='MP cost (T'+(tier+1)+')'; mi.value=Array.isArray(W.mp)?(W.mp[tier]||''):(W.mp||''); mi.placeholder=mpOf(W,tier); } }
$('#combine').addEventListener('click',()=>play(curLayers()));
function setSpot(p){ SPOT=p; $('#spotInfo').firstChild.textContent=p?`Ground spot: ${Math.round(p.x)}, ${Math.round(p.y)} `:'Ground spot: at range '; $('#spotClear').hidden=!p; }
cv.addEventListener('click',e=>{ const r=cv.getBoundingClientRect(), k=Math.min(r.width/cv.width,r.height/cv.height), ox=(r.width-cv.width*k)/2, oy=(r.height-cv.height*k)/2;
  setSpot({x:Math.min(880,Math.max(20,(e.clientX-r.left-ox)/k)),y:Math.min(425,Math.max(60,(e.clientY-r.top-oy)/k))}); });
cv.addEventListener('contextmenu',e=>{ e.preventDefault(); setSpot(null); });
$('#spotClear').addEventListener('click',()=>setSpot(null));
cv.title='Click to set the ground spot for pieces aimed at or centred on it; right-click to clear';
$('#spd').addEventListener('change',e=>{speed=+e.target.value; play(curLayers());});
document.querySelectorAll('select[data-map]').forEach(sel=>{ sel.innerHTML=mapOptions(); sel.addEventListener('change',e=>setMap(e.target.value)); });
{ const b=$('#blendCk'); if(b){ b.checked=BLEND; b.addEventListener('change',e=>setBlend(e.target.checked)); } }
$('#skForm').addEventListener('input',e=>{ const f=e.target.dataset.f; if(!f) return; if(!e.target.dataset.u){pushUndo(); e.target.dataset.u=1;}
  if(f.startsWith('b.')){ const k=f.slice(2); W.beast=Object.assign({},BEAST_DEF,W.beast||{}); if(/^(s\d(id|t)|biteId|biteFx|basic)$/.test(k)){ const B=Object.assign(beastCfg(W),W.beast); unitFieldSet(B,k,e.target.value); for(const f of ['skills','bite','basic']) W.beast[f]=B[f]; setDirty(true); renderSkill(); replay(); return; } if(tintFieldSet(W.beast,k,e.target)){ setDirty(true); if(e.target.type!=='color'&&k!=='tintS') renderSkill(); replay(); return; } W.beast[k]=(k==='p'||k==='skill')?e.target.value:(e.target.value===''?BEAST_DEF[k]:+e.target.value); setDirty(true); if(k==='p'||k==='skill') replay(); return; }
  if(f==='type'){ const nt=e.target.value, pre=nt==='beast'?'S':nt==='combo'?'C':'K'; if(UNSAVED.has(W.id)&&W.id[0]!==pre&&/^[KSC]\d+$/.test(W.id)){ const old=W.id; W.type=nt; const nid=nextId(pre); delete SKILLS[old]; UNSAVED.delete(old); W.id=nid; SKILLS[nid]=W; UNSAVED.add(nid); curSkillId=nid; } }
  if(f==='tnv'||f==='tnh'||f==='tnalt'){ W.tn=Array.isArray(W.tn)?W.tn:[]; while(W.tn.length<4) W.tn.push(null); const n=W.tn[tier]=Object.assign({},W.tn[tier]||{});
    if(f==='tnalt'){ const a=(n.alts||[])[+e.target.value]; if(a){ n.vi=a.vi; n.han=a.han||''; n.by=a.by; } setDirty(true); renderSkill(); return; }
    n[f==='tnv'?'vi':'han']=e.target.value; n.by='you'; setDirty(true); renderTierBtns&&renderTierBtns(); return; }
  if(f==='mpT'){ const a=Array.isArray(W.mp)?W.mp.slice():[0,1,2,3].map(i=>mpOf(W,i)); while(a.length<4) a.push(0); a[tier]=e.target.value===''?0:Math.max(0,Math.round(+e.target.value)); W.mp=a; setDirty(true); renderDmg(); return; }
  if(f==='cd'){ const a=Array.isArray(W.cd)?W.cd.slice():[0,0,0,0].map((_,i)=>+W.cd||0); while(a.length<4) a.push(0); a[tier]=e.target.value===''?0:Math.max(0,+e.target.value); W.cd=a; setDirty(true); renderDmg(); return; }
  if(f==='name'){ const b=document.querySelector('#sklist [aria-pressed=true] .nm'); if(b) b.textContent=e.target.value||'(unnamed)'; }
  W[f]=(f==='levels'||f==='mp'||f==='power'||f==='range')?(e.target.value===''?'':+e.target.value):e.target.value; if(f==='mp'||f==='power') renderInst(); setDirty(true); if(f==='voice'&&W.voice) playSnd(W.voice,1,true); if(f==='levels'&&tier>=W.levels){ tier=W.levels-1; } if(f==='type'){ renderSkill(); return; } if(f==='levels'){ renderTierBar(); renderLayers(); replay(); }   /* a new type can bring or take away the Beast panel */ if(f==='pose'||f==='range') replay(); if(f==='atk'){ renderSkill(); replay(); } if(f==='dtype') renderFx(); });
$('#skForm').addEventListener('change',e=>{ delete e.target.dataset.u; if(e.target.dataset.f==='power') renderDmg(); });
$('#skForm').addEventListener('click',e=>{ const b=e.target.closest('[data-copyid]'); if(!b) return; const id=b.dataset.copyid, i=b.previousElementSibling, done=()=>{ b.textContent='Copied'; setTimeout(()=>b.textContent='Copy',1200); };
  const fall=()=>{ i.focus(); i.select(); try{ if(document.execCommand('copy')) done(); }catch(_){} };
  try{ navigator.clipboard.writeText(id).then(done,fall); }catch(_){ fall(); } });
$('#tierText').addEventListener('input',e=>{ if(W){ W.text[tier]=e.target.value; setDirty(true);} });
$('#layers').addEventListener('input',e=>{ const el=e.target, k=el.dataset.k; if(!k) return; const {obj}=getRef(el.dataset.path);
  if(!el.dataset.u){ pushUndo(); el.dataset.u=1; }
  if(k==='snd'&&!el.value){ delete obj.snd; } else if(el.type==='checkbox') obj[k]=el.checked?1:0; else if(el.type==='number'){ const x=parseFloat(el.value); if(!isNaN(x)) obj[k]=x; else if(k==='hitT'||k==='areaR'||k==='touchR'||k==='hPct') delete obj[k]; } else if(k==='tint'&&!el.value){ delete obj.tint; } else obj[k]=el.value;
  if(k==='tint'&&el.type==='color'){ const sel=el.closest('label').querySelector('select'); if(sel&&!([...sel.options].some(o=>o.value===el.value))){ const o=document.createElement('option'); o.value=el.value; o.textContent='Custom '+el.value; sel.appendChild(o); } if(sel) sel.value=el.value; }
  changed((k==='tint'&&el.tagName==='SELECT')||k==='when'||k==='tintM'||k==='handle'||k==='chopAt'||k==='ghost'||k==='d'||k==='ftype'||k==='chase'||k==='impact'||k==='converge'||k==='then'||k==='next'||k==='rep'||k==='still'||k==='from'||k==='to'||k==='arr'||k==='life'||k==='att'||k==='rot'||k==='fixed'||k==='mirror'||k==='rndN'||k==='turn'||k==='zone'||k==='shape'||k==='flip'||k==='dmg'||k==='imp'||k==='pass'||((k==='chain'||k==='leash')&&L_chainToggled(el))); });
function L_chainToggled(el){ const was=el.dataset.was||el.defaultValue; el.dataset.was=el.value; return (+was>0)!==(+el.value>0); }
$('#layers').addEventListener('change',e=>{ delete e.target.dataset.u; if(e.target.dataset.k==='tint'&&e.target.type==='color') changed(true); if(e.target.dataset.k==='hPct'||e.target.dataset.k==='hGrp') changed(true); });
$('#layers').addEventListener('toggle',e=>{ const d=e.target; if(!d.matches||!d.matches('details.ckmenu')) return; if(d.open){ CKOPEN.clear(); CKOPEN.add(d.dataset.ckm); document.querySelectorAll('details.ckmenu[open]').forEach(x=>{ if(x!==d) x.open=false; }); } else CKOPEN.delete(d.dataset.ckm); },true);
document.addEventListener('click',e=>{ if(e.target.closest('details.ckmenu')) return; document.querySelectorAll('details.ckmenu[open]').forEach(x=>x.open=false); });
$('#layers').addEventListener('input',e=>{ const c=e.target; if(c.type!=='checkbox') return; const d=c.closest('details.ckmenu'); if(!d) return; const n=d.querySelectorAll('input[type=checkbox]:checked').length; const b=d.querySelector('summary b'); if(b) b.textContent=n?n+' on':'none on'; });
$('#layers').addEventListener('click',async e=>{ const b=e.target.closest('button[data-act]'); if(!b) return; const act=b.dataset.act, path=b.dataset.path;
  if(act==='pick'){ const cur=getRef(path).obj.p, beastTo=(o,id)=>{ if(String(id).startsWith('ally:')){ const A=allyFromPreset(id.slice(5))||blankAlly(); o.d='summon'; delete o.beastId; o.ally=A; o.p=AT[A.p]&&AT[A.p].bd?A.p:'B01'; return; } if(o.ally&&AT[id]&&AT[id].bd){ o.ally.p=AT[id].look||id; o.p=id; return; } delete o.beastId; delete o.ally; o.p=id; if(AT[id]&&AT[id].bd) o.d='summon'; else if(o.d==='summon') o.d='show'; }; openPicker(id=>{ pushUndo(); beastTo(getRef(path).obj,id); changed(true); },id=>{ const ls=clone(curLayers()); beastTo(getRefIn(ls,path).obj,id); return ls; },cur); return; }
  if(act==='hear'){ playSnd(layerSnd(getRef(path).obj),1,true); return; }
  if(act==='editcombo'){ const id=b.dataset.cid; if(SKILLS[id]){ if(dirty&&!(await askYes('This skill has unsaved changes. Leave them to edit the combo?','Leave them','Keep editing'))) return; BACK={id:curSkillId,tier}; openIn('combo',id); } return; }
  if(act==='unlink'){ pushUndo(); syncCombos(); const {obj,parent,idx}=getRef(path); const ex=expandCombos([obj]); ex.forEach(x=>delete x.cref); parent.splice(idx,1,...ex); changed(true); return; }
  if(act==='mkcombo'){ makeCombo(path); return; }
  if(act==='addhitcombo'){ openComboPicker(id=>{ pushUndo(); const o=getRef(path).obj; (o.hit=o.hit||[]).push(...comboCopy(id)); changed(true); $('#skMsg').textContent='Added a copy of the combo "'+comboName(id)+'" on hit.'; }); return; }
  if(act==='usecat'){ pushUndo(); const o=getRef(path).obj, d=PDMG[o.p]||{}; PDK.forEach(k=>{ if(d[k]!=null&&d[k]!=='') delete o[k]; }); changed(true); return; }
  if(act==='prev'||act==='next'){ const o=getRef(path).obj, sim=similar(o.p); if(!sim.length) return; let i=sim.indexOf(o.p); i=act==='next'?(i+1)%sim.length:(i-1+sim.length)%sim.length; pushUndo(); o.p=sim[i]; changed(true); play(curLayers()); return; }
  pushUndo(); const {obj,parent,idx}=getRef(path);
  if(act==='aspiece'){ const U=allyUnitDoc(obj), B=beastCfg(U||{}), id=pieceOfLook(B.p); if(id){ if(!obj.tint&&!obj.tintM) for(const k of TINTK) if(B[k]!=null&&B[k]!=='') obj[k]=B[k]; ['ally','beastId','uStr','us0','us1','us2','us3','usLv'].forEach(k=>delete obj[k]); obj.p=id; } }
  if(act==='del') parent.splice(idx,1);
  if(act==='dup') parent.splice(idx+1,0,clone(obj));
  if(act==='up'&&idx>0) [parent[idx-1],parent[idx]]=[parent[idx],parent[idx-1]];
  if(act==='down'&&idx<parent.length-1) [parent[idx+1],parent[idx]]=[parent[idx],parent[idx+1]];
  if(act==='addhitbeast'){ undoStack.pop(); openPicker(id=>{ pushUndo(); const o=getRef(path).obj; (o.hit=o.hit||[]).push(newL(id)); changed(true); },id=>{ const ls=clone(curLayers()); const o=getRefIn(ls,path).obj; (o.hit=o.hit||[]).push(newL(id)); return ls; },null,'__ally'); return; }
  if(act==='addevery'||act==='addwith'){ undoStack.pop(); const add=(o,id)=>(o.hit=o.hit||[]).push(act==='addwith'?{d:'show',p:id,when:'with',ldx:0,ldy:0}:{d:'show',p:id,when:'every',evMs:200});
    openPicker(id=>{ pushUndo(); add(getRef(path).obj,id); changed(true); },id=>{ const ls=clone(curLayers()); add(getRefIn(ls,path).obj,id); return ls; }); return; }
  if(act==='addhit'){ undoStack.pop(); openPicker(id=>{ pushUndo(); const o=getRef(path).obj; (o.hit=o.hit||[]).push({d:'show',p:id}); changed(true); },id=>{ const ls=clone(curLayers()); const o=getRefIn(ls,path).obj; (o.hit=o.hit||[]).push({d:'show',p:id}); return ls; }); return; }
  changed(true); });
const newD=()=>W.type==='attack'?(curLayers().length?'show':'fly'):'show';
const newL=id=>{ if(String(id).startsWith('ally:')){ const A=allyFromPreset(id.slice(5))||blankAlly(); return {d:'summon',p:AT[A.p]&&AT[A.p].bd?A.p:'B01',ally:A}; } if(AT[id]&&AT[id].bd) return {d:'summon',p:id}; if(AT[id]&&(CAT[id]||{}).kind==='tree') return {d:'show',p:id,to:'target',pos:'ground',rise:600}; const d=newD(), o={d,p:id}; if(d==='show'&&W.type!=='attack'){ if(curLayers().length) Object.assign(o,{pos:'head',life:'dur',att:'follow'}); else Object.assign(o,{to:'caster',life:'dur'}); } return o; };
$('#addLayer').addEventListener('click',()=>{ if(!W) return; openPicker(id=>{ pushUndo(); curLayers().push(newL(id)); changed(true); },id=>{ const ls=clone(curLayers()); ls.push(newL(id)); return ls; }); });
$('#layers').addEventListener('change',e=>{ const t=e.target.closest('[data-ap]'); if(!t||!W) return; const r=getRef(t.dataset.ap), o=r&&r.obj; if(!o||!o.ally) return; e.stopPropagation(); pushUndo();
  const A=o.ally, k=t.dataset.ak, v=t.value;
  if(k==='preset'){ const n=v&&allyFromPreset(v); if(n){ o.ally=n; o.p=AT[n.p]&&AT[n.p].bd?n.p:'B01'; } }
  else if(k==='name') A.name=v; else if(k==='el') A.el=v; else if(tintFieldSet(A,k,t,o)); else if(k==='p'){ A.p=v; o.p=AT[v]&&AT[v].bd?v:'B01'; }
  else if(!unitFieldSet(A,k,v)) A[k]=v===''?BEAST_DEF[k]:+v;
  changed(true); },true);
$('#layers').addEventListener('click',async e=>{ const b=e.target.closest('[data-apsave]'); if(!b||!W) return; const r=getRef(b.dataset.apsave), o=r&&r.obj; if(!o||!o.ally) return;
  const id=await UNITS.create(null,o.ally); if(id){ o.ally.from=id; $('#skMsg').textContent='Saved this beast as preset '+id+' (Allies & NPCs).'; changed(true); } });
$('#addBeast').addEventListener('click',()=>{ if(!W) return; openPicker(id=>{ pushUndo(); curLayers().push(newL(id)); changed(true); },id=>{ const ls=clone(curLayers()); ls.push(newL(id)); return ls; },null,'__ally'); });
$('#addCombo').addEventListener('click',()=>{ if(!W) return; openComboPicker(id=>{ pushUndo(); const ls=comboCopy(id); curLayers().push(...ls); changed(true); $('#skMsg').textContent='Added a copy of the combo "'+comboName(id)+'" ('+ls.length+' layer'+(ls.length>1?'s':'')+'). Change it freely here: the combo itself is not affected.'; }); });
async function makeCombo(path){ const {obj,parent,idx}=getRef(path); const nm=await askText('Name for the new combo (it can be reused in any skill):',(EDITS[obj.p]?.name)||obj.p); if(!nm) return;
  const id=nextId('C'), lay=clone(obj); delete lay.t; delete lay.leash; delete lay.ldx; delete lay.ldy; delete lay.when; delete lay.evMs;
  const doc={id,name:nm.trim().slice(0,80),type:'combo',levels:1,tiers:[[lay],[],[],[]],text:['','','',''],elements:(W.elements||[]).slice(),subs:(W.subs||[]).slice(),power:150,at:Date.now()};
  try{ await writeDoc('skills/'+id,doc); SKILLS[id]=doc; syncCombos(); $('#skMsg').innerHTML='Combo saved: '+esc(doc.name)+'. It is now in the Combo maker; this skill keeps its own copy of the piece.'; }
  catch(err){ $('#skMsg').textContent='Combo not saved: '+(err.message||err); } }
function comboList(){ return Object.values(SKILLS).filter(k=>k.type==='combo').sort((a,b)=>String(a.name).localeCompare(b.name)); }
function openComboPicker(cb){ const d=$('#cpick'); d._cb=cb; $('#cq').value=''; fillComboPicker(); d.showModal(); }
function fillComboPicker(){ const q=$('#cq').value.trim().toLowerCase(), list=comboList().filter(k=>!q||String(k.name).toLowerCase().includes(q)||String(k.id).toLowerCase().includes(q)||(k.school||'').toLowerCase().includes(q));
  $('#cgrid').innerHTML=list.length?list.slice(0,200).map(k=>{ const r=((k.tiers||[[]])[0]||[])[0]||{}; return `<button type="button" data-cid="${esc(k.id)}"><canvas width="120" height="90" data-thumb="${esc(r.p||'')}"></canvas><span><b>${esc(k.name)}</b><small><code class="kid">${esc(k.id)}</code> · ${k.source==='game'?'from the game'+(k.school?' · '+esc(k.school):''):'yours'}</small></span></button>`; }).join(''):'<p class="hint">No combos yet. Use Make combo on a piece, or browse the game combos.</p>';
  $('#cgrid').querySelectorAll('canvas[data-thumb]').forEach(c=>{ const id=c.dataset.thumb; const im=img(id); const go=()=>fitDraw(c.getContext('2d'),id,0,c.width,c.height,true); if(im.complete) go(); else im.onload=go; }); }
$('#copyPrev').addEventListener('click',()=>{ if(!W||tier===0) return; pushUndo(); W.tiers[tier]=clone(W.tiers[tier-1]); changed(true); });
$('#clearTier').addEventListener('click',()=>{ if(!W) return; pushUndo(); setCurLayers([]); changed(true); });
function undo(){ if(!undoStack.length) return; W=undoStack.pop(); setDirty(true); renderSkill(); }
$('#undo').addEventListener('click',undo);
addEventListener('keydown',e=>{ if((e.ctrlKey||e.metaKey)&&e.key==='z'&&view==='skills'&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)){ e.preventDefault(); undo(); } });
$('#revert').addEventListener('click',()=>{ if(!savedW) return; W=clone(savedW); undoStack=[]; setDirty(false); renderSkill(); });

async function writeDoc(path,val){ if(!db) throw new Error('Storage is not connected in this view'); await db.doc(path).set(val); }
async function saveSkill(){ if(!W) return false; $('#skMsg').textContent='Saving…';
  try{ { const nid=saveIdFor(W); if(nid!==W.id){ const old=W.id; delete SKILLS[old]; UNSAVED.delete(old); W.id=nid; if(UNSAVED&&!IDMAP[old]) UNSAVED.add(nid); if(curSkillId===old) curSkillId=nid; } }
    const v=normSkill(clone(W)); v.at=Date.now(); await writeDoc('skills/'+W.id,v); UNSAVED.delete(W.id); W.at=v.at; SKILLS[W.id]=clone(W); savedW=clone(W); setDirty(false); if(!visibleSkills().some(k=>k.id===W.id)){ onlyMine=false; selectFilter('',''); } else renderSkillList(); $('#skMsg').textContent=W.type==='combo'?'Saved.':'Saved. Publish it to use it in games.'; renderPub(); return true; }
  catch(err){ $('#skMsg').textContent='Not saved: '+(err.message||err); return false; } }
$('#saveSkill').addEventListener('click',saveSkill);
// ---------- short IDs ----------
// Skills are K001, K002…, combos C001, C002… (the next free number). Older long IDs were renamed once; config/idmap keeps
// old → new, so settings saved in a browser (arena teams, the open skill) and a builder left open with an old ID still land
// on the new one.
let IDMAP={}, LIVEK=null;   // LIVEK: the skills as last read from storage
function nextId(pre){ let mx=0; const re=new RegExp('^'+pre+'(\\d+)$'), seen=[...Object.keys(SKILLS),...(LIVEK?Object.keys(LIVEK):[]),...Object.values(IDMAP)];
  for(const k of seen){ const m=re.exec(k); if(m) mx=Math.max(mx,+m[1]); } return pre+String(mx+1).padStart(3,'0'); }
function newIdFor(k){ return nextId(k&&k.type==='combo'?'C':k&&k.type==='beast'?'S':'K'); }
function remapIds(m){ IDMAP=m||{}; const olds=Object.keys(IDMAP).filter(x=>/^[A-Za-z0-9_]+$/.test(x)); if(!olds.length) return;
  const re=new RegExp('(?<![A-Za-z0-9_])('+olds.join('|')+')(?![A-Za-z0-9_])','g');
  try{ for(let i=0;i<localStorage.length;i++){ const key=localStorage.key(i), val=localStorage.getItem(key); if(val&&val.search(re)>=0) localStorage.setItem(key,val.replace(re,x=>IDMAP[x]||x)); } }catch(e){}
  if(typeof ARENA!=='undefined'&&ARENA.cfg) ['A','B'].forEach(t=>(ARENA.cfg[t]||[]).forEach(c=>{ if(c&&Array.isArray(c.s)) c.s=c.s.map(x=>IDMAP[x]||x); }));
  if(curSkillId&&IDMAP[curSkillId]&&!dirty&&SKILLS[IDMAP[curSkillId]]) selectSkill(IDMAP[curSkillId],true); }
// before writing: an old long ID goes to its new name; a new skill whose number someone else took meanwhile gets the next one
function saveIdFor(k){ if(IDMAP[k.id]) return IDMAP[k.id]; if(UNSAVED.has(k.id)&&LIVEK&&LIVEK[k.id]) return newIdFor(k); return k.id; }
function newSkillObj(o={}){ const id=newIdFor(o);
  return Object.assign({id,elements:curEl&&curEl!=='__none'?[curEl]:[],subs:curSub&&curSub!=='__none'?[curSub]:[],mp:20,power:150,name:'New skill',han:'',realm:'',type:'attack',levels:4,effect:'',desc:'',text:['','','',''],tiers:blankTiers()},o,{id}); }
$('#newSkill').addEventListener('click',()=>{ if(!guard()) return; const isC=MODE==='combo'; const k=isC?newSkillObj({type:'combo',levels:1,name:'New combo',mp:0,tiers:blankTiers()}):newSkillObj(); if(isC&&SRC==='cgame'){ SRC=CBSRC='combo'; $('#srcSel').value='combo'; } else if(!isC&&SRC==='game'){ SRC=SKSRC='mine'; $('#srcSel').value='mine'; } SKILLS[k.id]=k; selectSkill(k.id,true); setLeft('arena'); UNSAVED.add(k.id); setDirty(true); $('#skMsg').innerHTML='<span class="dirty">'+(isC?'Not saved yet':'Not saved yet')+'</span>'; const n=document.querySelector('#skForm [data-f=name]'); if(n){ n.focus({preventScroll:true}); n.select(); } if(innerWidth<=900) $('#section').scrollIntoView(); });
$('#dupSkill').addEventListener('click',()=>{ if(!W||!guard()) return; const k=ownCopy(newSkillObj(clone(W))); k.name=W.name+' (copy)'; SKILLS[k.id]=k; selectSkill(k.id,true); UNSAVED.add(k.id); setDirty(true); });
// A copy is always yours: it loses the game's source tag, so it shows under "Mine" (or "Combos") and can be edited freely.
function ownCopy(k){ delete k.source; delete k.gid; delete k.visualOnly; return k; }
function uid(p){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,5); }
async function saveNamed(doc,msg){ doc.at=Date.now(); if(IDMAP[doc.id]){ delete SKILLS[doc.id]; doc.id=IDMAP[doc.id]; } await writeDoc('skills/'+doc.id,doc); SKILLS[doc.id]=clone(doc); syncCombos(); if(typeof CATK!=='undefined') CATK=null; $('#skMsg').textContent=msg; }
$('#saveAs').addEventListener('click',async()=>{ if(!W) return; const isC=W.type==='combo';
  const nm=await askText(isC?'Save this combo under a new name:':'Save this skill under a new name (all its levels):',W.name+(W.source==='game'?'':' (copy)')); if(!nm||!nm.trim()) return;
  try{ const v=ownCopy(normSkill(clone(W))); v.id=newIdFor(v); v.name=nm.trim().slice(0,80);
    await saveNamed(v,'');
    if(dirty&&savedW){ W=clone(savedW); SKILLS[W.id]=clone(savedW); } setDirty(false);   // the original stays exactly as it was last saved
    const want=isC?'combo':'mine'; if(SRC!=='all'&&SRC!==want){ SRC=want; $('#srcSel').value=want; }
    selectSkill(v.id,true); renderSkillList(); $('#skMsg').textContent='Saved as "'+v.name+'" (the original is unchanged). Find it in the Skill catalogue under '+(isC?'Combos':'Mine')+'.'; }
  catch(err){ $('#skMsg').textContent='Not saved: '+(err.message||err); } });
$('#levelCombo').addEventListener('click',async()=>{ if(!W) return; const ls=clone(curLayers()||[]); if(!ls.length){ $('#skMsg').textContent='This level is empty.'; return; }
  const nm=await askText('Name for the combo (this level, T'+(tier+1)+', with all its pieces and timing):',W.name+' T'+(tier+1)); if(!nm||!nm.trim()) return;
  // keep the timing relative to the first layer, so the combo starts when it is placed
  const t0=+ls[0].t||0; if(ls.every(L=>(+L.t||0)>=t0)) ls.forEach(L=>{ L.t=(+L.t||0)-t0; if(!L.t) delete L.t; });
  const doc={id:nextId('C'),name:nm.trim().slice(0,80),type:'combo',levels:1,tiers:[ls,[],[],[]],text:['','','',''],elements:(W.elements||[]).slice(),subs:(W.subs||[]).slice(),power:W.power??150,school:W.school};
  if(!doc.school) delete doc.school;
  try{ await saveNamed(doc,'Combo "'+doc.name+'" saved ('+ls.length+' layer'+(ls.length>1?'s':'')+'). Add it to any skill with + Add combo; it is also in the Skill catalogue under Combos.'); }
  catch(err){ $('#skMsg').textContent='Combo not saved: '+(err.message||err); } });
let delArm=0;
$('#delSkill').addEventListener('click',async()=>{ if(!W) return;
  if(Date.now()-delArm>4000){ delArm=Date.now(); $('#skMsg').innerHTML='<span class="dirty">Click Delete again to delete “'+esc(W.name)+'” for everyone.</span>'; return; }
  delArm=0; const id=W.id;
  try{ if(db&&savedW&&fromDb) await db.doc('skills/'+id).delete(); delete SKILLS[id]; dirty=false; W=null; selectFilter(curEl,curSub); $('#skMsg').textContent='Deleted.'; }
  catch(err){ $('#skMsg').textContent='Not deleted: '+(err.message||err); } });
$('#copyJson').addEventListener('click',async()=>{ if(!W) return; try{ await navigator.clipboard.writeText(JSON.stringify(W,null,1)); $('#skMsg').textContent='Skill JSON copied.'; }catch(e){ $('#skMsg').textContent='Copy blocked by the browser.'; } });
$('#copyAll').addEventListener('click',async()=>{ const out={elements:CFG.elements,subtypes:CFG.subs,instinct_rules:CFG.rules,skills:visibleSkills()};
  try{ await navigator.clipboard.writeText(JSON.stringify(out)); $('#skMsg').textContent='Copied the skills in view, with elements and rules, as JSON.'; }catch(e){ $('#skMsg').textContent='Copy blocked by the browser.'; } });

// elements & rules editor
let EW=null;
function elFormFill(){ EW=clone(CFG); for(const x of [...EW.elements,...EW.subs]){ const d=TYPE_DEF[x.id]||{res:'phys',fx:{kind:'none'}}; x.res=x.res||d.res; x.fx=fxMig(Object.assign({},d.fx,x.fx||{})); }
  const R=EW.rules;
  $('#elForm').innerHTML=`<div class="scroll"><table class="eltab"><thead><tr><th>Element</th><th>Chinese</th><th>English</th><th>Colour</th><th>Piece colours</th></tr></thead><tbody>${EW.elements.map((e,i)=>`<tr><td><b>${esc(e.id)}</b></td><td><input data-g="elements.${i}.han" value="${esc(e.han||'')}"></td><td><input data-g="elements.${i}.name" value="${esc(e.name||'')}"></td><td><input type="color" data-g="elements.${i}.hex" value="${esc(e.hex)}"></td><td><input data-g="elements.${i}.fams" value="${esc((e.fams||[]).join(', '))}"></td></tr>`).join('')}</tbody></table></div>
   <div class="scroll"><table class="eltab"><thead><tr><th>Sub type</th><th>Chinese</th><th>Usual element</th><th>Colour</th><th>Piece colours</th><th></th></tr></thead><tbody>${EW.subs.map((x,i)=>`<tr><td><input data-g="subs.${i}.id" value="${esc(x.id)}"></td><td><input data-g="subs.${i}.han" value="${esc(x.han||'')}"></td><td><select data-g="subs.${i}.parent"><option value="" ${x.parent?'':'selected'}>None</option>${EW.elements.map(e=>`<option value="${esc(e.id)}" ${x.parent===e.id?'selected':''}>${esc(e.id)}</option>`).join('')}</select></td><td><input type="color" data-g="subs.${i}.hex" value="${esc(x.hex)}"></td><td><input data-g="subs.${i}.fams" value="${esc((x.fams||[]).join(', '))}"></td><td><button type="button" class="btn sm" data-delsub="${i}">Remove</button></td></tr>`).join('')}</tbody></table></div>
   <div class="row" style="margin-top:6px"><button type="button" class="btn sm" id="addSub">+ Add sub type</button><span class="status">Piece colours: ${Object.keys(FAM).join(', ')}</span></div>
   <h3 style="font-size:17px;margin-top:14px">Damage types: resistance and status on hit</h3>
   <p class="hint" style="margin:0 0 6px">A skill deals the damage type of its sub type (or element). Here you set which resistance reduces it and what it can do to the target on each hit. The numbers come from the skill level (T1–T4).</p>
   <div class="scroll"><table class="eltab"><thead><tr><th>Type</th><th>Resisted by</th><th>Status on hit</th><th>Chance, strength and length at T1/T2/T3/T4</th></tr></thead><tbody>${[...EW.elements.map((x,i)=>['elements',i,x]),...EW.subs.map((x,i)=>['subs',i,x])].map(([g,i,x])=>{ const f=x.fx; return `<tr><td><b>${esc(x.id)}</b></td><td><select data-g="${g}.${i}.res">${RES.map(r=>`<option value="${r[0]}" ${x.res===r[0]?'selected':''}>${r[1]}</option>`).join('')}</select></td><td><select data-g="${g}.${i}.fx.kind">${Object.entries(FXKINDS).map(([k,n])=>`<option value="${k}" ${f.kind===k?'selected':''}>${n}</option>`).join('')}</select></td><td class="hint">${f.kind&&f.kind!=='none'?esc((dbKind(f.kind).hit||[100]).join('/')+' %: '+dbText({stat:f.kind==='slow'?'move':f.kind})):''}</td></tr>`; }).join('')}</tbody></table></div>
   <h3 style="font-size:17px;margin-top:14px">Instinct rules</h3>
   <div class="form">${[['main','One main element matches'],['dual','Both main elements match (dual-element skill)'],['sub','Each matching sub type (stacks)']].map(([k,l])=>`<label class="w2">${l}<span class="row"><span>MP ×</span><input type="number" step="0.05" min="0" data-g="rules.${k}.mp" value="${R[k].mp}" style="width:90px"><span>damage ×</span><input type="number" step="0.05" min="0" data-g="rules.${k}.dmg" value="${R[k].dmg}" style="width:90px"></span></label>`).join('')}</div>`;
  $('#elMsg').textContent=''; }
$('#elForm').addEventListener('input',e=>{ const g=e.target.dataset.g; if(!g) return; const p=g.split('.'); let o=EW; for(let i=0;i<p.length-1;i++) o=o[p[i]];
  const k=p[p.length-1]; o[k]=k==='fams'?e.target.value.split(',').map(x=>x.trim().toLowerCase()).filter(Boolean):(p[0]==='rules'||['chance','pct','secs','ticks'].includes(k)?(e.target.value===''?'':+e.target.value):e.target.value); });
$('#elForm').addEventListener('change',e=>{ if(e.target.matches('select[data-g]')) e.target.dispatchEvent(new Event('input',{bubbles:true})); });
$('#elForm').addEventListener('click',e=>{ const d=e.target.closest('[data-delsub]'); if(d){ EW.subs.splice(+d.dataset.delsub,1); elFormFillFrom(EW); return; }
  if(e.target.closest('#addSub')){ EW.subs.push({id:'New sub type',han:'',parent:'',hex:'#cccccc',fams:['white'],res:'phys',fx:{kind:'none'}}); elFormFillFrom(EW); } });
function elFormFillFrom(keep){ const k=keep||EW; const save=CFG; CFG=k; elFormFill(); CFG=save; EW=k; }
$('#saveEls').addEventListener('click',async()=>{ const ids=EW.subs.map(x=>x.id.trim()); if(ids.some(x=>!x)||new Set(ids).size!==ids.length){ $('#elMsg').textContent='Each sub type needs a unique name.'; return; }
  $('#elMsg').textContent='Saving…';
  try{ await writeDoc('config/elements',Object.assign(clone(EW),{at:Date.now()})); CFG=clone(EW); syncTypes(); $('#elMsg').textContent='Saved.'; renderEls(); renderSkillList(); if(W){ renderSkEls(); renderInst(); } }
  catch(err){ $('#elMsg').textContent='Not saved: '+(err.message||err); } });
// ---------- piece picker ----------
let pickCb=null, pickVis=new Set();
const pio=new IntersectionObserver(es=>es.forEach(en=>{ if(en.isIntersecting){pickVis.add(en.target); if(!en.target.dataset.id.startsWith('ally:')) img(en.target.dataset.id);} else pickVis.delete(en.target);}),{root:null,rootMargin:'200px'});
function sectFams(){ const k=W||{}; const ids=(k.elements||[]).concat(k.subs||[]); const f=[];
  ids.forEach(id=>{ const x=elOf(id)||subOf(id); if(x) f.push(...(x.fams||[])); });
  if(!f.length&&curEl&&curEl!=='__none'){ f.push(...((elOf(curEl)||{}).fams||[])); }
  if(!f.length) return Object.keys(FAM);
  return [...new Set([...f,'white'])]; }
let pickTry=null, pickSel=null, pickOrig=null, pickCur=null;
// the Use button names the card that will be kept
function pickUseLabel(){ const b=$('#puse'); if(!b) return; b.disabled=!pickSel; b.textContent=!pickSel?'Pick a card first':pickSel===pickCur?'Keep '+(String(pickSel).startsWith('ally:')?'this beast':pickSel):'Use '+(String(pickSel).startsWith('ally:')?'this beast':pickSel); }
function openPicker(cb,tryFn,cur,kind){ pickCb=cb; pickTry=tryFn||null; pickSel=cur||null; pickCur=cur||null; pickOrig=clone(curLayers()); { const pk=$('#pkind'); if(kind) pk.value=kind; else if(pk.value==='__ally') pk.value=''; PAGER.reset('pick'); }
  $('#pick').showModal(); renderPicker.jump=true; renderPicker(); if(pickSel) choose(pickSel,false); else $('#pinfo').innerHTML='<p class="status">Pick a card to preview it here.</p>'; pickUseLabel(); setTimeout(()=>{ const on=$('#pgrid2 button[aria-pressed=true]'); if(on) on.scrollIntoView({block:'nearest'}); else $('#pq').focus(); },0); }
function choose(id,tryIt=true){ pickSel=id; pickUseLabel(); if(String(id).startsWith('ally:')){ const U=id==='ally:new'?Object.assign(blankAlly(),{id:'new',name:'Blank beast'}):beastDoc(id.slice(5)); document.querySelectorAll('#pgrid2 button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.id===id));
    $('#pinfo').innerHTML=U?`<b>Ally · ${esc(U.id)} · ${esc(U.name||'')}</b> <span class="status">summons a unit on your team</span><br>${esc(unitLine(U))}${U.desc?'<br>'+esc(U.desc):''}<br><span class="status">You can change everything in the beast's own panel after adding it.</span>`:''; if(tryIt&&pickTry) play(pickTry(id)); return; }
  img(id); const c=CAT[id], e=EDITS[id]||{};
  document.querySelectorAll('#pgrid2 button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.id===id));
  $('#pinfo').innerHTML=`<b>${esc(id)}${e.name||c.name?' · '+esc(e.name||c.name):''}</b> <span class="status">${esc(c.colour)} · ${esc(e.kind||c.kind)} · ${c.dirs>1?c.dirs+' directions · ':''}${c.frames} frames · ${esc(c.school||'shared')}</span><br>${esc(e.desc||c.desc)}<br><span class="status">Sound: ${esc(sndName(pieceSnd(id)))}</span>`;
  if(tryIt&&pickTry) play(pickTry(id)); else if(tryIt) playSnd(pieceSnd(id)); }
function renderPicker(){
  pio.disconnect(); pickVis.clear();
  const q=$('#pq').value.trim().toLowerCase(), c=$('#pc').value, k=$('#pkind').value, fams=$('#pclass').checked&&!['beast','npc','tree'].includes(k)?sectFams():null;   // fighters and trees fit every class
  const list=D.cat.filter(p=>{ const e=EDITS[p.id]||{}; if(e.use==='no') return false; if(c&&p.colour!==c) return false; if(k&&(e.kind||p.kind)!==k) return false; if(fams&&!fams.includes(p.colour)) return false;
    if(q){ const h=(p.id+' '+(e.desc||p.desc)+' '+(e.name||p.name||'')+' '+(e.tags||'')+' '+(p.school||'')).toLowerCase(); if(!h.includes(q)) return false; } return true; });
  const allies=(k==='__ally')?[{id:'new',name:'Blank beast',el:'',p:'B01',hp:60,atk:50,def:50,move:110,max:2},...allyList()].filter(u=>!q||(u.id+' '+(u.name||'')+' '+(u.desc||'')+' '+unitLine(u)).toLowerCase().includes(q)):[];
  if(k==='__ally') list.length=0;
  $('#pn').textContent=(allies.length?allies.length+' all'+(allies.length===1?'y':'ies')+', ':'')+list.length+' pieces';
  const items=[...allies.map(u=>({ally:u})),...list.map(p=>({piece:p}))];
  if(renderPicker.jump&&pickSel){ const at=items.findIndex(x=>(x.ally?'ally:'+x.ally.id:x.piece.id)===pickSel); if(at>=0) PAGER.pages.pick=Math.floor(at/PAGER.per('pick')); } renderPicker.jump=false;
  const pg=PAGER.slice('pick',items); PAGER.draw('pick',items.length,['pkPager']);
  const pa=pg.filter(x=>x.ally).map(x=>x.ally), pl=pg.filter(x=>x.piece).map(x=>x.piece);
  $('#pgrid2').innerHTML=pa.map(u=>`<button data-id="ally:${esc(u.id)}" aria-pressed="${'ally:'+u.id===pickSel}">${'ally:'+u.id===pickCur?'<span class="pnow">In use</span>':''}<canvas width="200" height="150" data-id="ally:${esc(u.id)}"></canvas><span><b>Ally · ${esc(u.id)} · ${esc(u.name||'')}</b><br>${esc(unitLine(u))}</span></button>`).join('')+pl.map(p=>{const e=EDITS[p.id]||{}; return `<button data-id="${p.id}" aria-pressed="${p.id===pickSel}">${p.id===pickCur?'<span class="pnow">In use</span>':''}<canvas width="200" height="150" data-id="${p.id}"></canvas><span><b>${p.id}${e.name||p.name?' · '+esc(e.name||p.name):''}</b> · ${esc(p.colour)} · ${esc(e.kind||p.kind)}<br>${esc((e.desc||p.desc).slice(0,90))}</span></button>`;}).join('')||`<p class="status" style="grid-column:1/-1">Nothing matches.${fams?' <button class="btn sm" id="pallc">Show all colours</button>':''}${q||c||k?' <button class="btn sm" id="pclr">Clear filters</button>':''}</p>`;
  if(PAGER.pages.pick!==renderPicker.lastPg){ $('#pgrid2').scrollTop=0; renderPicker.lastPg=PAGER.pages.pick; }
  document.querySelectorAll('#pgrid2 canvas').forEach(c=>pio.observe(c));
}
['#pq','#pc','#pkind','#pclass'].forEach(s=>$(s).addEventListener('input',()=>{ PAGER.reset('pick'); renderPicker(); }));
PAGER.on.pick=()=>renderPicker();
$('#pgrid2').addEventListener('click',e=>{ if(e.target.id==='pallc'){ $('#pclass').checked=false; PAGER.reset('pick'); renderPicker(); } if(e.target.id==='pclr'){ $('#pq').value=''; $('#pc').value=''; if($('#pkind').value!=='__ally') $('#pkind').value=''; PAGER.reset('pick'); renderPicker(); } });
function usePick(id){ const cb=pickCb; pickCb=null; $('#pick').close(); cb&&cb(id); }
$('#pgrid2').addEventListener('click',e=>{ const b=e.target.closest('button[data-id]'); if(b) choose(b.dataset.id); });
$('#pgrid2').addEventListener('dblclick',e=>{ const b=e.target.closest('button[data-id]'); if(b) usePick(b.dataset.id); });
$('#pgrid2').addEventListener('keydown',e=>{ const b=e.target.closest('button[data-id]'); if(b&&e.key==='Enter'){ e.preventDefault(); usePick(b.dataset.id);} });
$('#puse').addEventListener('click',()=>{ if(pickSel) usePick(pickSel); });
$('#pclose').addEventListener('click',()=>$('#pick').close());
$('#pick').addEventListener('close',()=>{ pio.disconnect(); pickVis.clear(); if(pickCb){ pickCb=null; play(pickOrig||curLayers()); } pickTry=null; });

// ---------- piece catalogue ----------
let shown=60, list=[];
const vis=new Set();
const io=new IntersectionObserver(es=>es.forEach(en=>{ if(en.isIntersecting){vis.add(en.target); img(en.target.dataset.id);} else vis.delete(en.target);}),{rootMargin:'200px'});
function usedMap(){ const U={}; Object.values(SKILLS).forEach(k=>{ const ids=new Set(); (k.tiers||[]).forEach(t=>collect(t,ids)); collect(k.show,ids); ids.forEach(id=>(U[id]=U[id]||[]).push(k.name)); }); return U; }
let USED={};
function uprightAuto(id){ const a=AT[id]; if(a&&a.dirs>1) return false; const k=(EDITS[id]&&EDITS[id].kind)||(CAT[id]&&CAT[id].kind); return k!=='projectile'; }
function syncUpr(){ const U={}; for(const id in CAT){ const e=EDITS[id]; U[id]=e&&e.upright!=null&&e.upright!==''?!!+e.upright:uprightAuto(id); } UPR=U; }
function syncPdmg(){ syncUpr(); const P={}; for(const id in EDITS){ const d=EDITS[id]&&EDITS[id].dmg; if(d&&Object.keys(d).length) P[id]=d; } PDMG=P; if(typeof W!=='undefined'&&W&&view==='skills'){ renderLayers(); } }
const isEd=e=>!!(e&&(e.name||e.desc||e.el||(e.els&&e.els.length)||e.kind||e.tags||e.use||e.notes||e.snd||e.dkind));
function merged(c){ const e=EDITS[c.id]||{}; return {snd:e.snd||'',name:e.name||c.name||'',desc:e.desc||c.desc,el:e.el||c.element||'',kind:e.kind||c.kind,tags:e.tags||'',use:e.use||'',notes:e.notes||'',ed:isEd(e)}; }
function filt(){ USED=usedMap();
  const q=$('#q').value.trim().toLowerCase(), fs=$('#fs').value, fk=$('#fk').value, fc=$('#fc').value, fe=$('#fe').value, fel=$('#fel').value;
  list=D.cat.filter(c=>{ const m=merged(c);
    if(fs&&(c.school||'Shared / other')!==fs) return false; if(fk&&m.kind!==fk) return false; if(fc&&c.colour!==fc) return false; if(fel){ const E=pieceElems(c.id); if(fel==='__multi'?E.length<2:fel==='__none'?E.length>0:!E.includes(fel)) return false; }
    if(fe==='ed'&&!m.ed) return false; if(fe==='un'&&m.ed) return false; if(fe==='used'&&!USED[c.id]) return false;
    if(q){ const h=(c.id+' '+m.desc+' '+c.path+' '+m.name+' '+m.tags+' '+m.notes+' '+(c.school||'')).toLowerCase(); if(!h.includes(q)) return false; }
    return true; });
  PAGER.reset('pieces'); renderCards(); bulkBar(); }
// a piece's element: the one its default debuff comes from (changes with the piece's own debuff choice)
const PELEMS=["Kim","Mộc","Thủy","Hỏa","Thổ","Lôi","Băng","Phong","Độc"];
function pieceElem(p){ return pieceElems(p)[0]||''; }
function elemOptions(){ const ids=[...(CFG.elements||[]).map(e=>e.id),...(CFG.subs||[]).map(e=>e.id)]; for(const e of PELEMS) if(!ids.includes(e)) ids.push(e); return ids; }
function isSubEl(e){ return !(CFG.elements||[]).some(x=>x.id===e); }
function fillElFilter(){ const sel=$('#fel'); if(!sel||!D) return; const v=sel.value, n={}; for(const c of D.cat) for(const e of pieceElems(c.id)) n[e]=(n[e]||0)+1;
  const opt=e=>`<option value="${esc(e)}">${esc(e)}${isSubEl(e)?' (sub type)':''} · ${n[e]||0}</option>`, ids=elemOptions();
  sel.innerHTML='<option value="">All elements</option><optgroup label="Elements">'+ids.filter(e=>!isSubEl(e)).map(opt).join('')+'</optgroup><optgroup label="Sub types">'+ids.filter(isSubEl).map(opt).join('')+'</optgroup><option value="__multi">In more than one</option><option value="__none">No element</option>';
  sel.value=[...sel.options].some(o=>o.value===v)?v:''; }
// chips to pick elements: click adds one (the first is the main one), click again removes it
function elPickHtml(els,attr){ return elemOptions().map(e=>{ const i=els.indexOf(e); return `<button type="button" class="elchip${i>=0?' on':''}" ${attr} data-elt="${esc(e)}" style="--ec:${esc(elHex(e))}" aria-pressed="${i>=0}" title="${i===0?'Main element: gives the default debuff':i>0?'Also this element':'Add this element'}">${i>=0?'<small>'+(i+1)+'</small> ':''}${esc(e)}</button>`; }).join(''); }
function toggleEl(els,e){ const a=els.slice(), i=a.indexOf(e); if(i>=0) a.splice(i,1); else a.push(e); return a; }
async function savePieceEls(id,els){ const cur=Object.assign({},EDITS[id]||{}); cur.els=els; cur.el=els[0]||''; cur.at=Date.now(); EDITS[id]=cur; try{ await writeDoc('pieces/'+id,cur); return true; }catch(e){ $('#dbst').textContent='Could not save: '+e.message; return false; } }
let PEL_OPEN='';
function renderCards(){
  io.disconnect(); vis.clear();
  $('#pcount').textContent=`${list.length} of ${D.cat.length}`;
  const pageList=PAGER.slice('pieces',list); PAGER.draw('pieces',list.length,['pPager','pPager2']);
  $('#pgrid').innerHTML=pageList.map(c=>{ const m=merged(c), a=AT[c.id]||{};
    return `<article class="pc"><canvas width="300" height="216" data-id="${c.id}"></canvas><div class="b">
     <div class="t"><b>${c.id}${m.name?' · '+esc(m.name):''}</b><span><span class="sw" style="background:${esc(c.swatch||'#888')}"></span> ${esc(c.colour||'')} · ${esc((DKINDS[pieceDkind(c.id)]||{}).name||'')}</span></div>
     <div class="elrow">${PEL_OPEN===c.id?elPickHtml(pieceElems(c.id),'data-pel="'+c.id+'"')+`<button type="button" class="btn sm" data-peldone="1">Done</button>`
       :pieceElems(c.id).map((e,i)=>`<span class="elchip on" style="--ec:${esc(elHex(e))}">${i===0&&pieceElems(c.id).length>1?'<small>main</small> ':''}${esc(e)}</span>`).join('')+`<button type="button" class="btn sm" data-pelopen="${c.id}" title="Change this piece's elements">✎ Elements</button>`}</div>
     <div class="d">${esc(m.desc)}</div>
     <div class="m">${esc(c.school||'Shared / other')} · ${esc(m.kind)} · ${c.w}×${c.h} · ${a.dirs>1?(a.dax?'<b title="Picks the view that matches its flight direction. Hover to see every view.">'+a.dirs+' directions</b> · ':a.dirs+' dirs · '):''}${a.dax?a.n:c.frames} frames</div>
     <div class="m">${esc(c.path)}</div>
     <div class="m">Sound: ${esc(sndName(pieceSnd(c.id)))}${m.snd?' (your choice)':c.snd_src?' ('+(c.snd_src==='game'?'from the game files':'suggested')+')':''} <button class="btn sm" data-hear="${c.id}" style="min-height:30px;padding:2px 8px;margin:0" aria-label="Play sound">▶</button></div>
     ${USED[c.id]?`<div class="m">Used in: ${esc(USED[c.id].slice(0,3).join(', '))}${USED[c.id].length>3?' +'+(USED[c.id].length-3):''}</div>`:''}
     ${PDMG[c.id]&&catText(PDMG[c.id])?`<div class="m">Damage: ${esc(catText(PDMG[c.id]))}</div>`:''}
     ${m.ed?`<div class="ed">Edited${m.use?' · usable: '+esc(m.use):''}${m.tags?' · '+esc(m.tags):''}</div>`:''}
     <button class="btn sm" data-edit="${c.id}">Edit</button></div></article>`;}).join('');
  $('#more').hidden=true;
  document.querySelectorAll('#pgrid canvas').forEach(c=>io.observe(c)); }
$('#more').addEventListener('click',()=>{shown+=60; renderCards();});
PAGER.on.pieces=()=>renderCards();
function bulkBar(){ const box=$('#bulkEl'); if(!box) return; const on=!!($('#q').value.trim()||$('#fs').value||$('#fk').value||$('#fc').value||$('#fel').value||$('#fe').value)&&list.length>0&&list.length<=150;
  box.hidden=!on; if(!on) return; $('#bulkTxt').textContent=`Change the elements of the ${list.length} piece${list.length===1?'':'s'} shown:`;
  const v=$('#bulkSel').value; $('#bulkSel').innerHTML=elemOptions().map(e=>`<option value="${esc(e)}">${esc(e)}</option>`).join(''); if(v) $('#bulkSel').value=v; }
$('#bulkEl').addEventListener('click',async e=>{ const b=e.target.closest('[data-bulk]'); if(!b) return; const el=$('#bulkSel').value, mode=b.dataset.bulk, ids=list.map(c=>c.id); let n=0;
  for(const id of ids){ const E=pieceElems(id); let N=mode==='add'?(E.includes(el)?E:[...E,el]):mode==='main'?[el,...E.filter(x=>x!==el)]:E.filter(x=>x!==el); if(N.join('|')===E.join('|')) continue;
    if(!(await savePieceEls(id,N))) break; n++; $('#bulkMsg').textContent=`Saving ${n}…`; }
  $('#bulkMsg').textContent=`Changed ${n} piece${n===1?'':'s'}.`; syncPdmg&&syncPdmg(); fillElFilter(); filt(); });
['#q','#fs','#fk','#fc','#fel','#fe'].forEach(s=>$(s).addEventListener('input',filt));
let dlgPiece=null, DLG_ELS=[]; const dcv=$('#dcv');
$('#f_els').addEventListener('click',e=>{ const t=e.target.closest('[data-elt]'); if(!t) return; e.preventDefault(); DLG_ELS=toggleEl(DLG_ELS,t.dataset.elt); $('#f_els').innerHTML=elPickHtml(DLG_ELS,'data-del="1"');
  const o=$('#f_dk').options[0]; if(o){ const k=DLG_ELS.length?elKind(DLG_ELS[0]):((CAT[dlgPiece]||{}).dkind||'flinch'); o.textContent='Automatic: '+((DKINDS[k]||DKINDS.flinch).name)+(DLG_ELS[0]?' (from '+DLG_ELS[0]+')':''); } });
$('#pgrid').addEventListener('click',async e=>{ const o=e.target.closest('[data-pelopen]'); if(o){ PEL_OPEN=o.dataset.pelopen; renderCards(); return; }
  if(e.target.closest('[data-peldone]')){ PEL_OPEN=''; fillElFilter(); filt(); return; }
  const t=e.target.closest('[data-pel][data-elt]'); if(t){ const id=t.dataset.pel; await savePieceEls(id,toggleEl(pieceElems(id),t.dataset.elt)); syncPdmg&&syncPdmg(); renderCards(); return; }
  const b=e.target.closest('[data-edit]'); if(!b) return;
  const c=CAT[b.dataset.edit], m=merged(c); dlgPiece=c.id; img(c.id);
  $('#dt').textContent=c.id+' · '+(c.school||'Shared / other'); $('#dfile').textContent=c.path+' · '+c.w+'×'+c.h+' · '+c.frames+' frames';
  $('#f_snd').innerHTML=sndOptions(m.snd,'Default: '+sndName(c.snd||null)+(c.snd_src?' ('+(c.snd_src==='game'?'game':'suggested')+')':''));
  { const d=(EDITS[c.id]||{}).dmg||{}; $('#f_dmg').value=d.dmg||''; $('#f_imp').value=d.imp??''; $('#f_every').value=d.every??''; $('#f_pass').value=d.pass==null||d.pass===''?'':String(+d.pass); $('#f_areaR').value=d.areaR??''; $('#f_touchR').value=d.touchR??''; $('#f_share').value=d.share??'';
    $('#f_areaR').placeholder='art: '+Math.round(areaOf(c.id,1)); $('#f_touchR').placeholder='art: '+Math.round(touchOf(c.id,1)); $('#f_ptype').innerHTML=typeOptions(d.ptype||'',['','The skill\'s type']); }
  { const dk=(EDITS[c.id]||{}).dkind||'', cc=CAT[c.id]||{}; $('#f_dk').innerHTML=`<option value="">Automatic: ${esc((DKINDS[cc.dkind]||DKINDS.flinch).name)} (${esc(cc.delem||'')}${cc.dwhy?', '+esc(cc.dwhy):''})</option>`+Object.entries(DKINDS).map(([k,v])=>`<option value="${k}">${esc(v.name)} (${esc(v.el)})</option>`).join(''); $('#f_dk').value=dk; }
  { const u=(EDITS[c.id]||{}).upright; $('#f_up').value=u==null||u===''?'':String(+u); $('#f_upauto').textContent='Automatic: '+((AT[c.id]&&AT[c.id].dirs>1)?'picks the matching direction view':uprightAuto(c.id)?'stays upright':'turns to follow its path'); }
  $('#f_name').value=m.name; $('#f_desc').value=m.desc; DLG_ELS=pieceElems(c.id).slice(); $('#f_els').innerHTML=elPickHtml(DLG_ELS,'data-del="1"'); $('#f_kind').value=m.kind; $('#f_tags').value=m.tags; $('#f_use').value=m.use; $('#f_notes').value=m.notes;
  $('#dmsg').textContent=db?'':'Storage is not connected in this view, so edits cannot be saved here.'; $('#dlg').showModal(); });
$('#dlg').addEventListener('close',()=>{dlgPiece=null;});
$('#cq').addEventListener('input',fillComboPicker);
$('#cgrid').addEventListener('click',e=>{ const b=e.target.closest('button[data-cid]'); if(!b) return; const d=$('#cpick'), cb=d._cb; d.close(); if(cb) cb(b.dataset.cid); });
$('#save').addEventListener('click',async e=>{ e.preventDefault(); if(!dlgPiece) return;
  const val={...($('#f_up').value!==''?{upright:+$('#f_up').value}:{}),...($('#f_dk').value?{dkind:$('#f_dk').value}:{}),snd:$('#f_snd').value,name:$('#f_name').value.trim(),desc:$('#f_desc').value.trim(),el:DLG_ELS[0]||'',els:DLG_ELS.slice(),kind:$('#f_kind').value,tags:$('#f_tags').value.trim(),use:$('#f_use').value,notes:$('#f_notes').value.trim(),at:Date.now()};
  { const d={}, num=id=>{ const x=$(id).value; return x===''?null:+x; }; if($('#f_dmg').value) d.dmg=$('#f_dmg').value; [['imp','#f_imp'],['every','#f_every'],['areaR','#f_areaR'],['touchR','#f_touchR'],['share','#f_share']].forEach(([k,id])=>{ const x=num(id); if(x!=null&&!isNaN(x)) d[k]=x; }); if($('#f_pass').value!=='') d.pass=+$('#f_pass').value; if($('#f_ptype').value) d.ptype=$('#f_ptype').value; val.dmg=d; }
  $('#dmsg').textContent='Saving…';
  try{ await writeDoc('pieces/'+dlgPiece,val); EDITS[dlgPiece]=val; syncPdmg(); $('#dmsg').textContent='Saved.'; renderCards(); setTimeout(()=>$('#dlg').close(),400); }
  catch(err){ $('#dmsg').textContent='Could not save: '+(err.message||err); } });
$('#csv').addEventListener('click',async()=>{ USED=usedMap();
  const q=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
  const rows=[['id','class','element','colour','kind','your_name','description','tags','usable','notes','w','h','frames','dirs','file','used_in'].join(',')];
  D.cat.forEach(c=>{const m=merged(c); rows.push([c.id,c.school||'',m.el||c.element_hint||'',c.colour,m.kind,m.name,m.desc,m.tags,m.use,m.notes,c.w,c.h,c.frames,c.dirs,c.path,(USED[c.id]||[]).join('; ')].map(q).join(','));});
  try{ await navigator.clipboard.writeText(rows.join('\n')); $('#csv').textContent='Copied'; }catch(e){ $('#csv').textContent='Copy blocked'; }
  setTimeout(()=>$('#csv').textContent='Copy as CSV',1500); });

function tiersTable(){
  const f=s=>s?esc(s.replace(/\{/g,'(').replace(/\}/g,')').replace(/\),\(/g,') (')):'—';
  $('#sctab tbody').innerHTML=D.scaling.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(FORMS[r.form]||r.form)}</td><td>${esc(r.num)}</td><td>${f(r.skill_misslenum_v)}</td><td>${f(r.skill_eventskilllevel)}${r.events.some(x=>x!=='0')?' · event '+esc(r.events.filter(x=>x!=='0').join(',')):''}</td><td>${f(r.missle_lifetime_v)}</td><td>${f(r.skill_attackradius)}</td></tr>`).join(''); }

// ---------- frame loop and routing ----------
// ---------- short descriptions of skills (what they do, level by level) ----------
function pieceName(p){ const n=(EDITS[p]&&EDITS[p].name)||(CAT[p]&&CAT[p].name)||''; if(n) return n+' ('+p+')'; const d=(CAT[p]&&((EDITS[p]&&EDITS[p].desc)||CAT[p].desc))||''; return p+(d?' "'+d.split(/[,.;–]/)[0].trim().slice(0,40)+'"':''); }
const fxText=b=>`${BSTATUS[b.stat]?(b.stat==='frost'?'frost −'+(b.val||50)+'% healing':b.stat==='poison'?'poison '+(b.val??100)+'% of the hit':BSHORT[b.stat]):(b.val>0?'+':'')+b.val+(b.stat==='res'?' '+(b.type||'all')+' resist':'% '+BSHORT[b.stat])} for ${b.secs||5}s${b.chance!=null&&+b.chance<100?' ('+b.chance+'% chance)':''}`;
function layerBrief(L,child){ if(!L||!L.p) return ''; const d=DEL[L.d]?DEL[L.d].label.split('(')[0].trim().toLowerCase():L.d;
  const n=L.rndN&&+L.nMax>(+L.n||1)?(+L.n||1)+'–'+L.nMax+'× ':+L.n>1?L.n+'× ':'';
  const where=[L.from?'from '+L.from:'',L.to?'to '+L.to:'',L.pos?L.pos:'',L.life==='dur'?'stays '+(L.dur||1500)+' ms':L.life==='end'?'until the skill ends':''].filter(Boolean).join(', ');
  const seen=isRide(L), R=seen?{x:0}:resolveDmg(L,child), FR=seen?null:resolveFriend(L), fx=[];
  if(R.x>0&&!R.noDmg) fx.push(`${R.type==='aoe'?'area':R.pass?'pass-through':'single-target'} damage ${R.share}%${R.x>1?' ×'+R.x:''}${L.ptype?' ('+L.ptype+')':''}`);
  { const DB=seen?[]:layerDebuffs(L,R); if(DB.length) fx.push('debuffs enemies '+(+L.dbOn===1&&(L.debuffs||[]).length?DB.map(b=>dbText(b)+(+b.chance<100?' ('+b.chance+'% chance)':'')).join(', '):(DB.some(b=>b.stat==='poison')?'poison + ':'')+(pieceKinds(L.p).length>1?pieceKinds(L.p).map(k=>(DKINDS[k]||{}).name).join(' → ')+' in turn, one per impact ('+pieceChance()+'% chance)':(DKINDS[pieceDkind(L.p)]||{}).name+' ('+DB.map(b=>dbText(b)).join(', ')+', '+pieceChance()+'% chance)'))); }
  if(FR){ const who=FR.single?'one friend':'friends in its area'; if(FR.share>0) fx.push(`heals ${who} ${FR.share}%${FR.x>1?' ×'+FR.x:''}`); if((FR.buffs||[]).length) fx.push(`buffs ${who} `+FR.buffs.map(fxText).join(', ')); }
  const say=ls=>ls.map(h=>layerBrief(h,true)).filter(Boolean), kids=say(onHits(L)), more=(L.hit||[]).filter(h=>isDrop(h)||isRide(h)).map(h=>(isDrop(h)?`every ${dropGap(h)} ms on its way → `:'moving along → ')+layerBrief(h,true)).join('; ');
  return `${n}${pieceName(L.p)}, ${d}${where?' ('+where+')':''}${L.tint?', tinted '+L.tint:''}: ${fx.length?fx.join('; '):'visual only'}${kids.length?'; on impact → '+kids.join(' + '):''}${more?'; '+more:''}`; }
function skillBrief(K){ if(!K) return ''; const lines=[`${K.name||'(unnamed)'} [${K.id}] — ${K.type||'?'}${(K.elements||[]).length?', '+K.elements.join('/'):''}${(K.subs||[]).length?', '+K.subs.join('/'):''}, Power ${K.power||0}%${K.mp?', MP '+[0,1,2,3].filter(t=>((K.tiers||[])[t]||[]).length).map(t=>mpOf(K,t)).join('/'):''}`];
  if(K.effect||K.desc) lines.push('  Idea: '+String(K.effect||K.desc).replace(/\s+/g,' ').slice(0,200));
  const fxOn=Object.entries(K.fx||{}).filter(([,o])=>o&&o.on).map(([k,o])=>k+(o.pct!=null?' '+o.pct+'%':'')+(o.secs!=null?' '+o.secs+'s':'')+(o.chance!=null&&+o.chance<100?' ('+o.chance+'% chance)':''));
  if(fxOn.length) lines.push('  On every hit (skill status): '+fxOn.join(', '));
  if((K.buffs||[]).length) lines.push('  Skill buffs: '+K.buffs.map(b=>`${BWHO[b.who]||b.who}: ${b.who==='enemy'?dbText(b):fxText(b)}`).join('; '));
  (K.tiers||[]).forEach((ls,t)=>{ if(!ls||!ls.length) return; let F=0; try{ F=skillModel(K,t).M.F; }catch(e){}
    lines.push(`  T${t+1}${tierName(K,t)?' «'+tierLabel(K,t)+'»':''}${cdOf(K,t)?' (cooldown '+cdOf(K,t)+' s)':''}${F?' [damage factor '+F.toFixed(2)+']':''}: `+(DB_T=skillDtype(K),ls).map(L=>layerBrief(L,false)).filter(Boolean).join(' | ')); });
  return lines.join('\n'); }
// ---------- heroes: races, attributes and levels ----------
// Every hero has a race (its base stats at level 1 and how much they grow per level, up to level 100) and three attributes.
// Each level gives 1 attribute point. A point raises the stats of its attribute by the same % for every race, so races keep
// their character: Lực (strength) → max HP, HP regen, physical resist, physical attack; Trí (intelligence) → magic resist,
// magic damage, MP regen; Mẫn (agility) → cast range, move speed, attacks / casts per second.
const HSTAT={crit:'Critical chance %',critd:'Critical damage %',hp:'Max HP',hpr:'HP regen /s',pres:'Physical resist %',patk:'Physical attack',mp:'Max MP',mpr:'MP regen /s',mres:'Magic resist %',matk:'Magic damage',range:'Cast range px',move:'Move speed px/s',aspd:'Casts / attacks per s'};
const ATTR={str:{name:'Lực 力',en:'Strength',stats:{hp:1.3,hpr:2,pres:0.8,patk:1.0}},int:{name:'Trí 智',en:'Intelligence',stats:{mres:1.2,matk:2.0,mpr:2}},agi:{name:'Mẫn 敏',en:'Agility',stats:{range:0.4,move:0.5,aspd:1.45,crit:1.0,critd:0.5}}};
const RACES={
  nhan:{name:'Nhân tộc 人族',en:'Human',note:'Balanced: no weak side, no strong side.',
    b:{crit:[25,0],critd:[200,0],hp:[1900,190],hpr:[9.5,0.95],pres:[9,0.13],patk:[20.5,2.05],mp:[150,10],mpr:[2,0.15],mres:[9,0.13],matk:[20.5,2.05],range:[300,0.6],move:[90,0.1],aspd:[0.8,0.006]}},
  linh:{name:'U Linh tộc 幽靈族',en:'Wisp',note:'Strong magic, high magic resist, large MP and long range — but low HP and almost no physical resist: dies fast to physical attacks.',
    b:{crit:[22,0],critd:[210,0],hp:[1560,156],hpr:[6,0.6],pres:[4,0.06],patk:[15,1.5],mp:[210,15],mpr:[3,0.225],mres:[13,0.18],matk:[25.5,2.55],range:[340,0.7],move:[95,0.1],aspd:[0.8,0.006]}},
  thu:{name:'Thú tộc 獸族',en:'Beast',note:'Most HP and HP regen, strong physical attack and resist, the hardest crits, quick on its feet — but weak magic, little MP and the shortest range.',
    b:{crit:[24,0.02],critd:[215,0],hp:[2050,205],hpr:[13.5,1.35],pres:[11,0.15],patk:[21,2.1],mp:[140,9],mpr:[2,0.12],mres:[7,0.1],matk:[18,1.8],range:[280,0.45],move:[100,0.12],aspd:[0.78,0.006]}},
  tien:{name:'Tiên tộc 仙族',en:'Fairy',note:'Fastest: most casts per second, the highest critical chance, fastest move, long range, good magic — but fragile, and its crits hit a little softer.',
    b:{crit:[30,0],critd:[190,0],hp:[1620,162],hpr:[7.5,0.75],pres:[7,0.11],patk:[18.5,1.85],mp:[170,11],mpr:[2.25,0.175],mres:[10,0.14],matk:[22,2.2],range:[330,0.8],move:[105,0.14],aspd:[0.88,0.0072]}}};
function heroStats(race,lv,pt){ const R=RACES[race]||RACES.nhan, L=Math.max(1,Math.min(100,lv|0)), o={};
  for(const k in R.b){ const [b,g]=R.b[k]; o[k]=b+g*(L-1); }
  for(const a in ATTR) for(const k in ATTR[a].stats) o[k]*=1+ATTR[a].stats[k]/100*(+pt[a]||0);
  o.pres=Math.min(75,o.pres); o.mres=Math.min(75,o.mres); o.crit=Math.min(100,o.crit); return o; }
const tierForLevel=lv=>lv>=75?3:lv>=50?2:lv>=25?1:0;
const mpCost=(K,t)=>mpOf(K,t);
// skill level 1-10 (team game): T1 at 1, T2 at 3, T3 at 6, T4 at 10. Inside a T each level adds damage and heals (+10 %),
// cuts the cooldown (-5 %, at most -40 %) and costs a little more MP (+5 %); every level also strengthens buffs (+6 %)
// and makes them last longer (+4 %). Debuffs follow the T instead (DEBUFFS).
const SL_START=[1,3,6,10];
const slTier=sl=>sl>=10?3:sl>=6?2:sl>=3?1:0;
function slMult(sl){ sl=Math.max(1,Math.min(10,Math.round(+sl||1))); const t=slTier(sl), r=sl-SL_START[t]; return {dmg:1+0.10*r,cd:Math.max(0.6,1-0.05*r),mp:1+0.05*r,em:1+0.06*(sl-1),dm:1+0.04*(sl-1)}; }

// ---------- arena: two teams of heroes ----------
const GLOB_DEF={race:'',lvMin:10,lvMax:100,split:'random',tier:'hero',types:'attack,buff,debuff,passive',dup:'',mirror:''};
const ARENA={on:false,paused:true,units:[],cfg:{A:[],B:[]},events:[],over:'',
  glob:(()=>{ try{ return Object.assign({},GLOB_DEF,JSON.parse(localStorage.getItem('ws_arena_glob')||'{}')); }catch(e){ return Object.assign({},GLOB_DEF); } })(),
  saveGlob(){ try{ localStorage.setItem('ws_arena_glob',JSON.stringify(this.glob)); }catch(e){} },
  renderGlob(){ const G=this.glob, sel=(k,o)=>`<select data-ag="${k}">${Object.entries(o).map(([v,l])=>`<option value="${v}" ${String(G[k])===v?'selected':''}>${l}</option>`).join('')}</select>`, types=String(G.types).split(',');
    $('#arGlob').innerHTML=`<label>Race${sel('race',Object.assign({'':'Random'},Object.fromEntries(Object.entries(RACES).map(([k,r])=>[k,r.name]))))}</label>
      <label>Level from<input type="number" min="1" max="100" data-ag="lvMin" value="${G.lvMin}"></label><label>Level to<input type="number" min="1" max="100" data-ag="lvMax" value="${G.lvMax}"></label>
      <label style="grid-column:span 2">Attribute points${sel('split',{random:'Random split',even:'Even (a third each)',race:'Suit the race (Wisp Trí, Beast Lực, Fairy Mẫn, Human even)',str:'Mostly Lực (60 %)',int:'Mostly Trí (60 %)',agi:'Mostly Mẫn (60 %)'})}</label>
      <label style="grid-column:span 2">Skill level${sel('tier',{hero:'By hero level (T2 at 25, T3 at 50, T4 at 75)',random:'Random',0:'Always T1',1:'Always T2',2:'Always T3',3:'Always T4'})}</label>
      <label style="grid-column:span 2">Skill types drawn<span class="row" style="gap:8px;flex-wrap:wrap">${['attack','buff','debuff','passive'].map(t=>`<label class="ck" style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-agt="${t}" ${types.includes(t)?'checked':''}>${t}</label>`).join('')}</span></label>
      <label class="ck" style="display:flex;gap:6px;align-items:center;grid-column:span 2"><input type="checkbox" data-ag="dup" ${G.dup?'checked':''}> A hero may draw the same skill twice</label>
      <label class="ck" style="display:flex;gap:6px;align-items:center;grid-column:span 2"><input type="checkbox" data-ag="mirror" ${G.mirror?'checked':''}> Team B gets the same random draws as team A (fair test)</label>
      <label class="ck"><button type="button" class="btn sm" data-agreset="1">Defaults</button></label>`; },
  skills(){ return Object.values(SKILLS).filter(k=>k&&k.type!=='combo'&&k.type!=='beast'&&(k.tiers||[]).some(t=>t&&t.length)).sort((a,b)=>String(a.name).localeCompare(String(b.name))); },
  pool(){ const ty=String(this.glob.types).split(',').filter(Boolean), p=this.skills().filter(k=>ty.includes(k.type)); return p.length?p:this.skills(); },
  rnd(a,b){ return a+Math.floor(Math.random()*(b-a+1)); },
  slot(){ return {race:'',lv:'',str:'',int:'',agi:'',look:'',s:['','',''],t:['','','']}; },
  ui(){ this.renderGlob(); const n=+$('#arN').value; for(const t of ['A','B']){ const c=this.cfg[t]; while(c.length<n) c.push(this.slot()); c.length=n; } this.renderCfg(); if(this.paused) this.preview(); },
  renderCfg(){ const sk=this.skills(), looks=Object.values(CASTERS).filter(x=>x.id!=='__hero_edit'), WF=WORLD.data&&WORLD.fight;
    if(WF) $('#arB').innerHTML='<p class="hint">'+esc(WORLD.map(WF.map).n)+': '+WF.n+' mobs'+(WF.boss?' and a boss':'')+', level '+WF.lv+'. Turn Map battle off to set up a second hero team.</p>';
    for(const t of WF?['A']:['A','B']) $('#ar'+t).innerHTML=this.cfg[t].map((c,i)=>{ const id=t+i;
      const num=(k,l,ph,mx)=>`<label>${l}<input type="number" min="0" max="${mx}" data-ar="${id}" data-ak="${k}" value="${esc(c[k])}" placeholder="${ph}"></label>`;
      const skSel=j=>{ const K=SKILLS[c.s[j]]||SKILLS[IDMAP[c.s[j]]], lvs=K?(K.tiers||[]).map((x,q)=>x&&x.length?q:-1).filter(q=>q>=0):[0,1,2,3];
        return `<label style="grid-column:span 2">Skill ${j+1}${j===0?' (used first)':''}<select data-ar="${id}" data-ak="s" data-aj="${j}"><option value="">Random</option>${sk.map(k=>`<option value="${esc(k.id)}" ${c.s[j]===k.id?'selected':''}>${esc(k.name)} · ${esc(k.type)}</option>`).join('')}</select></label>
          <label>Level<select data-ar="${id}" data-ak="t" data-aj="${j}"><option value="">By hero level</option>${lvs.map(q=>`<option value="${q}" ${String(c.t[j])===String(q)?'selected':''}>T${q+1}</option>`).join('')}</select></label>`; };
      return `<div class="arrow"><label>${t}${i+1} race<select data-ar="${id}" data-ak="race"><option value="">Random</option>${Object.entries(RACES).map(([k,r])=>`<option value="${k}" ${c.race===k?'selected':''}>${r.name}</option>`).join('')}</select></label>
        ${num('lv','Hero level','1–100',100)}${num('str','Lực (str)','random',100)}${num('int','Trí (int)','random',100)}${num('agi','Mẫn (agi)','random',100)}
        <label>Look<select data-ar="${id}" data-ak="look"><option value="">Random</option>${looks.map(x=>`<option value="${x.id}" ${c.look===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>
        ${skSel(0)}${skSel(1)}${skSel(2)}</div>`; }).join(''); },
  build(){ const sk=this.skills(), looks=Object.keys(CASTERS).filter(id=>id!=='__hero_edit'&&!CASTERS[id].world); this.units=[]; if(!sk.length) return; const now=performance.now(), WF=WORLD.data&&WORLD.fight;
    const G=this.glob, drawn=[], lo=Math.max(1,Math.min(100,+G.lvMin||1)), hi=Math.max(lo,Math.min(100,+G.lvMax||100)), pool=this.pool();
    for(const t of WF?['A']:['A','B']) this.cfg[t].forEach((c,i)=>{ const M=(t==='B'&&G.mirror&&drawn[i])||null;   // mirrored: B takes A's random draws for its blank fields
      const race=c.race||(M?M.race:G.race||Object.keys(RACES)[this.rnd(0,3)]), lv=c.lv!==''?Math.max(1,Math.min(100,+c.lv)):(M?M.lv:WF?WF.lv:this.rnd(lo,hi));
      // attribute points: one per level; blank ones share what is left, the way the random settings say
      const pt={str:c.str===''?null:+c.str,int:c.int===''?null:+c.int,agi:c.agi===''?null:+c.agi}, used=Object.values(pt).reduce((a,v)=>a+(v||0),0), free=Math.max(0,lv-used), open=Object.keys(pt).filter(k=>pt[k]==null);
      if(open.length){ const focus=G.split==='race'?({linh:'int',thu:'str',tien:'agi'}[race]||''):['str','int','agi'].includes(G.split)?G.split:'';
        const w=M&&M.w?open.map(k=>M.w[k]):open.map(k=>G.split==='random'?Math.random()+0.15:focus?(k===focus?3:1):1), sw=w.reduce((a,b)=>a+b,0); let left=free;
        open.forEach((k,j)=>{ pt[k]=j===open.length-1?left:Math.round(free*w[j]/sw); left-=pt[k]; }); }
      const hs=heroStats(race,lv,pt), picked=[], wts={str:pt.str,int:pt.int,agi:pt.agi};
      if(c.fixed){ const skills=[0,1,2].map(j=>{ const K=SKILLS[c.s[j]]||SKILLS[IDMAP[c.s[j]]]; if(!K) return null; const lvs=(K.tiers||[]).map((x,q)=>x&&x.length?q:-1).filter(q=>q>=0); if(!lvs.length) return null;
          const sl=Math.max(1,Math.min(10,+(c.sl&&c.sl[j])||1)), want=slTier(sl), tier=lvs.includes(want)?want:(lvs.filter(q=>q<=want).pop()??lvs[0]), m=slMult(sl);
          m.dmg*=COMBAT.level_mult(want)/COMBAT.level_mult(tier);   // a skill without art for its T still gets that T's strength
          return {K,tier,sl,m,ready:0,mp:Math.round(mpCost(K,tier)*m.mp)}; }).filter(Boolean);
        const n=this.cfg[t].length, x=t==='A'?this.rnd(110,250):this.rnd(650,790), y=Math.round(175+(i+0.5)*230/n+this.rnd(-12,12));
        const u={arena:1,team:t,id:t+(i+1),name:c.label||'',gk:c.gk||'',i,x,y,home:{x,y},race,lv,pt,hs,hp:hs.hp,max:Math.round(hs.hp),baseMax:Math.round(hs.hp),mp:hs.mp,mpMax:Math.round(hs.mp),baseMp:Math.round(hs.mp),
          look:c.look&&CASTERS[c.look]?c.look:lookFor(race,looks,()=>this.rnd(0,1e9)),skills,res:Object.fromEntries(RES.map(r=>[r[0],r[0]==='phys'?hs.pres:hs.mres])),fx:{rd:{}},state:'stand',st:now,alpha:1,next:now+this.rnd(200,700),face:t==='A'?0:Math.PI,
          stat:{dmg:0,heal:0,taken:0,healed:0,buffs:0,debuffs:0,casts:0,attacks:0,mpUsed:0,used:[0,0,0],kills:0,killLv:[]}};
        u.hp=u.max; this.units.push(u); return; }
      const skills=[0,1,2].map(j=>{ let K=SKILLS[c.s[j]]||SKILLS[IDMAP[c.s[j]]]||(M&&!c.s[j]?SKILLS[M.s[j]]:null); if(!K){ const p2=G.dup?pool:pool.filter(k=>!picked.includes(k)); K=p2[this.rnd(0,p2.length-1)]||pool[0]; } picked.push(K);
        const lvs=(K.tiers||[]).map((x,q)=>x&&x.length?q:-1).filter(q=>q>=0);
        const want=c.t[j]!==''?+c.t[j]:(M&&M.t[j]!=null&&!c.s[j])?M.t[j]:G.tier==='hero'?tierForLevel(lv):G.tier==='random'?lvs[this.rnd(0,lvs.length-1)]:+G.tier;
        const tier=lvs.includes(want)?want:lvs.filter(q=>q<=want).pop()??lvs[0];
        return {K,tier,ready:0,mp:mpCost(K,tier)}; });
      if(t==='A') drawn[i]={race,lv,w:open.length?Object.fromEntries(Object.keys(pt).map(k=>[k,Math.max(0.001,pt[k])])):null,s:skills.map(x=>x.K.id),t:skills.map(x=>x.tier),look:null};
      const n=this.cfg[t].length, x=t==='A'?this.rnd(110,250):this.rnd(650,790), y=Math.round(175+(i+0.5)*230/n+this.rnd(-12,12));
      const u={arena:1,team:t,id:t+(i+1),i,x,y,home:{x,y},race,lv,pt,hs,hp:hs.hp,max:Math.round(hs.hp),baseMax:Math.round(hs.hp),mp:hs.mp,mpMax:Math.round(hs.mp),baseMp:Math.round(hs.mp),
        look:c.look||(t==='B'&&G.mirror&&drawn[i]&&drawn[i].look)||lookFor(race,looks,()=>this.rnd(0,1e9)),skills,res:Object.fromEntries(RES.map(r=>[r[0],r[0]==='phys'?hs.pres:hs.mres])),fx:{rd:{}},state:'stand',st:now,alpha:1,next:now+this.rnd(200,700),face:t==='A'?0:Math.PI,
        stat:{dmg:0,heal:0,taken:0,healed:0,buffs:0,debuffs:0,casts:0,attacks:0,mpUsed:0,used:[0,0,0],kills:0,killLv:[]}};
      if(t==='A'&&drawn[i]) drawn[i].look=u.look; u.hp=u.max; this.units.push(u); });
    if(WF) this.units.push(...WORLD.foes(now));
    for(const u of this.units) this.mkSide(u); },
  mkSide(u){ const me=u, foes=()=>this.units.filter(x=>x.team!==me.team), mates=()=>this.units.filter(x=>x.team===me.team&&x.state!=='die');
      u.side={me:u,get T(){ return foes(); },main:null,foesAlive(){ const a=foes().filter(alive); return a.length?a:foes(); },matesAlive(){ return mates().filter(x=>x!==me); },mates(){ return mates(); },
        info:null,get atk(){ return me.hs.patk; },atkFor:t=>t==='phys'?me.hs.patk:me.hs.matk,healAtk:()=>me.hs.matk,
        tally:(q,kind,amt,cm)=>{ ARENA.events.push({kind,from:me,to:q,amt}); if(kind==='dmg'){ me.stat.dmg+=amt; if(cm) me.stat.crits=(me.stat.crits||0)+1; if(q.stat) q.stat.taken+=amt; } else { me.stat.heal+=amt; if(q.stat) q.stat.healed+=amt; } },
        log:(q,kind,b)=>{ ARENA.events.push({kind,from:me,to:q,b}); me.stat[kind==='buff'?'buffs':'debuffs']++; }}; },
  preview(){ this.build(); this.on=true; inst=[]; FT=[]; playing=false; this.over=''; this.paused=true; this.events=[]; this.report(); $('#arMsg').textContent='Press Fight to start.'; },
  start(){ if(!this.keepLimit) this.limit=0; this.keepLimit=0; this.build(); this.units.forEach(u=>(u.skills||[]).forEach(x=>{ if(x&&x.K&&x.K.tiers) warmLayers(expandCombos(clone(x.K.tiers[x.tier]||[])),0); })); inst=[]; FT=[]; RINGS=new Map(); this.events=[]; this.over=''; this.paused=false; speed=$('#arSlow').checked?0.5:1; playing=true; tStart=performance.now(); lastNow=0; this.on=true; this.rep=0; $('#arMsg').textContent='Fighting…'; },
  stop(){ this.on=false; this.paused=true; playing=false; this.onOver=null; this.limit=0; inst=[]; FT=[]; speed=1; if(typeof resetTargets==='function') resetTargets(); },
  nearestFoe(u){ let b=null; for(const q of this.units) if(q.team!==u.team&&alive(q)&&(!b||gdist(u,q)<gdist(u,b))) b=q; return b; },
  hurtMate(u){ let b=null; for(const q of this.units) if(q.team===u.team&&alive(q)&&q.hp<q.max*0.9&&(!b||q.hp/q.max<b.hp/b.max)) b=q; return b; },
  range(u,now){ return u.hs.range; },
  aspd(u,now){ return Math.max(0.2,u.hs.aspd*(1+buffSum(u,'aspd',now)/100)); },
  // cast speed above the race's own (agility points, attack-speed buffs) also makes cooldowns recover faster, in proportion
  cdRate(u,now){ const R=RACES[u.race].b.aspd, base=R[0]+R[1]*(u.lv-1); return Math.max(0.5,this.aspd(u,now)/base); },
  // the first skill in order that is ready, affordable and has a use right now
  // how close a skill must be: melee skills (skill setting Attack: melee) reach 80 px like in the skill builder; ranged skills reach
  // the hero's cast range, or the skill's own Range scaled by the hero's cast range (agility) against its race's
  reachFor(u,s,now){ const K=s.K; if(u.summon) return unitReach(u,s); if(K.atk==='melee') return MELEE_REACH; const R=RACES[u.race].b.range, base=R[0]+R[1]*(u.lv-1);
    return +K.range>0?+K.range*this.range(u,now)/base:this.range(u,now); },
  isSupport(K){ return K.type==='buff'||K.type==='passive'; },
  // the next attack skill it wants to use (first in order that is off cooldown and affordable): the hero walks into that skill's reach
  wanted(u,now){ if(u.summon&&now<(u.nextCast||0)) return null; for(const s of u.skills) if(!this.isSupport(s.K)&&now>=s.ready&&u.mp>=s.mp) return s; return null; },
  pick(u,foe,now){
    for(let j=0;j<u.skills.length;j++){ const s=u.skills[j], K=s.K; if(now<s.ready||u.mp<s.mp) continue;
      const support=this.isSupport(K);
      if(!support){ if(gdist(u,foe)<=this.reachFor(u,s,now)) return {j,tgt:foe}; if(s===this.wanted(u,now)) return null; continue; }   // wait to reach the first ready attack skill
      if(support&&gdist(u,foe)<=this.range(u,now)+150){ const m=this.hurtMate(u); const heals=(K.tiers[s.tier]||[]).some(L=>resolveFriend(L)&&resolveFriend(L).share>0);
        if(heals?m:now>=(s.activeUntil||0)) return {j,tgt:m||u}; } }   // a pure buff is not recast while it is still up
    return null; },
  cast(u,j,tgt,now,T){ const s=u.skills[j], K=s.K, S=Object.create(u.side);   // one side object per cast: its pieces keep this skill's numbers
    S.info={power:(+K.power||100)*(s.m?s.m.dmg:1),lv:s.tier,dlv:s.lvl??s.tier,inst:1,dtype:skillDtype(K),fx:K.fx||{},buffs:K.buffs||[],sid:K.id+'@'+u.id,em:s.m?s.m.em:1,dm:s.m?s.m.dm:1};
    S.main=tgt; u.state='atk'; u.st0=now; u.stat.casts++; u.stat.used[j]++; u.mp-=s.mp; u.stat.mpUsed+=s.mp;
    applyBuffs(u,'self',now,S.info,S); for(const m of S.mates()) applyBuffs(m,'team',now,S.info,S);
    const ls=tie(expandCombos(clone((K.tiers||[])[s.tier]||[]))).filter(l=>l&&l.d!=='dash');
    for(const l of ls) spawn(l,T+250,{sc:S});
    s.ready=now+(s.cd?s.cd:Math.max(u.summon?UNIT_MIN_CD:0,cdOf(K,s.tier)*(s.m?s.m.cd:1)))*1000/speed/this.cdRate(u,now); if(u.summon) u.nextCast=now+unitCastGap(u)/speed; u.next=now+1000/this.aspd(u,now)/speed;
    { const secs=[...(K.buffs||[]).map(b=>+b.secs||5),...ls.flatMap(l=>[...(+l.fOn?(l.fbuffs||[]).map(b=>+b.secs||5):[]),l.life==='dur'?(+l.dur||1500)/1000:0])]; s.activeUntil=now+Math.max(3,...secs)*1000/speed; }
    FT.push({x:u.x,y:u.y-128,t:now,txt:(s.sl&&tierName(K,s.tier))||K.name,col:s.bite?'#ffd6a0':u.team==='A'?'#bfe6ff':'#ffc9c2'}); },
  attack(u,foe,now){ // a normal attack: physical, no MP, one hit (an ally with a basic combo casts that instead)
    u.state='atk'; u.st0=now; u.stat.attacks++; u.next=now+1000/this.aspd(u,now)/speed;
    if(u.summon&&u.basic){ const K=u.basic.K, S=Object.create(u.side); S.info={power:100,lv:0,inst:1,dtype:skillDtype(K),fx:K.fx||{},buffs:[],sid:K.id+'@'+u.id}; S.main=foe;
      if(u.nfx&&(u.nfx.buffs||[]).length) applyList(u,u.nfx.buffs,'nfxb|'+u.id,now,false,null,0);
      for(const l of tie(withHitFx(expandCombos(clone((K.tiers||[])[0]||[])),u)).filter(l=>l&&l.d!=='dash')) spawn(l,(now-tStart)*speed+60,{sc:S}); return; }
    const cm=rollCrit(u,now), raw=u.hs.patk*(0.9+Math.random()*0.2)*(cm||1)*Math.max(0,1+buffSum(u,'dmg',now)/100), d=COMBAT.resisted(raw,resOf(foe,'phys',now));
    foe.lastBy=u; hurt(foe,d,now,'#e8e2d0',cm); reflectTo(u,foe,d,now); if(u.summon) unitHitFx(u,foe,now,raw); if(cm) u.stat.crits=(u.stat.crits||0)+1; this.events.push({kind:'dmg',from:u,to:foe,amt:d}); u.stat.dmg+=d; if(foe.stat) foe.stat.taken+=d; },
  update(now,dt){ if(this.paused) return; const T=(now-tStart)*speed;
    for(const u of this.units){ const F=u.fx;
      if(u.state==='die'){ u.alpha=u.summon?Math.max(0,1-(now-u.st)/700):Math.max(0.25,1-(now-u.st)/1200); continue; }
      if(F.poison){ for(const P of F.poison){ while(P.left>0&&now>=P.next&&alive(u)){ P.left--; P.next+=P.int; dot(u,P,now); } } F.poison=F.poison.filter(P=>P.left>0); if(!F.poison.length) F.poison=null; if(!alive(u)) continue; }
      friendTicks(u,now); buffTick(u,now); if(!alive(u)) continue;
      // natural regeneration (frost and healing received apply to HP)
      const fz=frostLeft(u,now);
      u.hp=Math.min(u.max,u.hp+u.hs.hpr*dt*healEff(u,now)/100); u.mp=Math.min(u.mpMax,u.mp+u.hs.mpr*dt*fz);
      pullDrift(u,now,dt); if(F.stun&&now<F.stun) continue;
      if(this.over){ if(u.state!=='stand'){ u.state='stand'; u.st=now; } continue; }
      const foe=this.nearestFoe(u); if(!foe) continue;
      if(u.state==='atk'&&now-u.st0<380) continue;
      u.face=gang(u,foe);
      const ready=now>=u.next, p=ready?this.pick(u,foe,now):null;
      if(p){ this.cast(u,p.j,p.tgt,now,T); continue; }
      const w=this.wanted(u,now), atkReach=Math.min(this.range(u,now),200), reach=w?this.reachFor(u,w,now):atkReach;   // walk to the reach of the next skill, else of a normal attack
      if(gdist(u,foe)>reach){ if(u.state!=='run'){ u.state='run'; u.st=now; } const k=Math.min(0.9,(reach*0.85)/Math.max(1,gdist(u,foe)));
        moveTo(u,{x:foe.x+(u.x-foe.x)*k,y:foe.y+(u.y-foe.y)*k},u.hs.move*slowMult(u,now),dt); continue; }
      if(u.state!=='stand'){ u.state='stand'; u.st=now; }
      if(ready&&gdist(u,foe)<=atkReach) this.attack(u,foe,now); }   // normal attacks reach 200 px at most
    for(const u of this.units) if(u.state==='die'&&!u.kc){ u.kc=1; if(u.summon) continue; const k=u.lastBy&&(u.lastBy.owner||u.lastBy); /* a beast's kill counts for its summoner; killing a beast is not a kill */ if(k&&k.team&&k.team!==u.team&&k.stat){ k.stat.kills=(k.stat.kills||0)+1; (k.stat.killLv=k.stat.killLv||[]).push(u.lv); } }
    if(!this.over&&this.limit&&now-tStart>this.limit){ const hp=t=>this.units.filter(u=>u.team===t&&!u.summon&&alive(u)).reduce((a,u)=>a+u.hp/u.max,0), a=hp('A'), b=hp('B'); this.over=Math.abs(a-b)<0.01?'draw':a>b?'A':'B'; this.tEnd=now; $('#arMsg').textContent='Time up.'; }
    const aliveT=t=>this.units.some(u=>u.team===t&&!u.summon&&alive(u));   // the fight is decided by the heroes
    if(!this.over&&(!aliveT('A')||!aliveT('B'))){ this.over=aliveT('A')?'A':aliveT('B')?'B':'draw'; this.tEnd=now; $('#arMsg').textContent=this.over==='draw'?'Draw.':'Team '+this.over+' wins in '+((now-tStart)/1000).toFixed(1)+' s.'; }
    for(const u of this.units){ if(u.hp<-0.01||u.hp>u.max+0.01||!isFinite(u.hp)||u.mp<-0.01) this.events.push({kind:'bad',to:u,amt:u.hp}); }
    if(view==='arena'&&now-(this.rep||0)>1200){ this.rep=now; this.report(); }   // the table only while it can be seen
    if(this.over&&now-this.tEnd>2500){ this.paused=true; this.report(); if(this.onOver){ const f=this.onOver; this.onOver=null; f(); } } },
  bars(now){ for(const u of this.units){ if(u.state==='die') continue; const w=46,x=u.x-w/2,y=u.y-barUp(u); cx.save(); cx.fillStyle='rgba(0,0,0,.6)'; cx.fillRect(x-1,y-1,w+2,9);
    cx.fillStyle=u.team==='A'?'#5fc8ff':'#ff6a5a'; cx.fillRect(x,y,w*Math.max(0,u.hp/u.max),4); cx.fillStyle='#8f7bff'; cx.fillRect(x,y+5,w*Math.max(0,u.mp/u.mpMax),2);
    cx.font='bold 10px system-ui,sans-serif'; cx.textAlign='center'; cx.fillStyle=u.team==='A'?'#bfe6ff':'#ffc9c2';
    const eff=healEff(u,now); cx.fillText((u.name||u.id)+(u.summon?' (beast)':u.mob?' Lv'+u.lv:' '+RACES[u.race].en+' Lv'+u.lv)+(u.fx.hot?' ✚':'')+(eff!==100?' heal '+eff+'%':'')+buffTag(u,now),u.x,y-3); cx.restore(); } },
  report(){ const E=this.events, cnt=k=>E.filter(e=>e.kind===k).length, wrong=k=>E.filter(e=>e.kind===k&&(k==='dmg'||k==='debuff'?e.from.team===e.to.team:e.from.team!==e.to.team)).length;
    const nD=cnt('dmg'), nH=cnt('heal'), nB=cnt('buff'), nDb=cnt('debuff'), bad=cnt('bad'), wD=wrong('dmg'), wH=wrong('heal'), wB=wrong('buff'), wDb=wrong('debuff'), now=performance.now();
    const ck=(ok,txt)=>`<li class="${ok?'ck-ok':'ck-bad'}">${ok?'✓':'✗'} ${txt}</li>`;
    const effOK=this.units.every(u=>u.state==='die'||Math.abs(Math.round(u.baseMax*Math.max(0.1,1+buffSum(u,'maxhp',now)/100))-u.max)<=1);
    const orderOK=this.units.every(u=>u.skills.every((s,j)=>s.ready<=0||true));
    this.checks={nD,nH,nB,nDb,bad,wD,wH,wB,wDb,effOK};
    const f=x=>Math.round(x).toLocaleString(), f1=x=>(+x).toFixed(x<10?2:0);
    $('#arOut').innerHTML=`<h3 style="margin:14px 0 4px">Checks</h3><ul style="margin:0;padding-left:18px;line-height:1.7">
      ${ck(wD===0,`Damage (skills and normal attacks) lands only on the other team: ${nD} hit${nD===1?'':'s'}${wD?', '+wD+' on a team mate':''}.`)}
      ${ck(wDb===0,`Debuffs land only on the other team: ${nDb}${wDb?', '+wDb+' on a team mate':''}.`)}
      ${ck(wH===0,`Heals land only on the own team: ${nH}${wH?', '+wH+' on an enemy':''}.`)}
      ${ck(wB===0,`Buffs land only on the own team: ${nB}${wB?', '+wB+' on an enemy':''}.`)}
      ${ck(bad===0,`HP stays between 0 and max, MP never below 0${bad?': '+bad+' times outside':''}.`)}
      ${ck(effOK,'Max HP follows the max-HP buffs and debuffs on every hero.')}
      ${(()=>{ const R=E.filter(e=>e.kind==='reflect'), w=R.filter(e=>e.from.team===e.to.team).length; return R.length?ck(w===0,`Damage return hits the attacker (the other team): ${R.length}${w?', '+w+' wrong':''}.`):''; })()}</ul>
      <div class="scroll"><table class="eltab" style="margin-top:8px"><thead><tr><th>Hero</th><th>Race · Lv</th><th>Lực/Trí/Mẫn</th><th>HP</th><th>MP</th><th>P.atk / M.dmg</th><th>P.res / M.res</th><th>Range · speed · casts/s</th><th>Crit % · crit dmg %</th><th>Skills (casts) in order</th><th>Normal attacks</th><th>Damage dealt</th><th>Healing done</th><th>Buffs / debuffs given</th><th>Damage taken</th><th>Active effects</th></tr></thead><tbody>
      ${this.units.map(u=>{ const B=(u.fx.buffs||[]).filter(b=>now<b.until), st=u.hs; return `<tr><td style="color:${u.team==='A'?'#7fc8ff':'#ff8a8a'}">${u.id}${u.state==='die'?' ✝':''}</td><td>${u.mob?esc(u.name):RACES[u.race].name} · ${u.lv}</td><td>${u.pt.str}/${u.pt.int}/${u.pt.agi}</td><td>${f(u.hp)}/${u.max}</td><td>${f(u.mp)}/${u.mpMax}</td><td>${f(st.patk)} / ${f(st.matk)}</td><td>${f(st.pres)}% / ${f(st.mres)}%</td><td>${f(st.range)} · ${f(st.move)} · ${f1(this.aspd(u,now))}</td><td>${(()=>{ const C=critOf(u,now); return Math.round(C.c)+'% · '+Math.round(C.d)+'%'+(u.stat.crits?' ('+u.stat.crits+' crits)':''); })()}</td>
        <td>${u.skills.map((s,j)=>`${j+1}. <span title="${esc(this.brief(s.K))}">${esc(s.K.name)}</span> T${s.tier+1} (${u.stat.used[j]}, ${s.mp} MP${cdOf(s.K,s.tier)?', cd '+cdOf(s.K,s.tier)+' s':''}${this.isSupport(s.K)?'':', '+(s.K.atk==='melee'?'melee '+MELEE_REACH:'reach '+Math.round(this.reachFor(u,s,now)))+' px'})`).join('<br>')}</td><td>${u.stat.attacks}</td><td>${f(u.stat.dmg)}</td><td>${f(u.stat.heal)}${u.stat.regen>=1?` <span class="hint">(+${f(u.stat.regen)} regen received)</span>`:''}</td><td>${u.stat.buffs} / ${u.stat.debuffs}</td><td>${f(u.stat.taken)}</td>
        <td>${B.map(b=>`${b.val>0?'▲+':'▼'}${b.val}${b.stat==='res'?' res':'% '+BSHORT[b.stat]}`).join(', ')}${hasDebuff(u,'frost',now)?' ❄':''}${u.fx.poison?' ☠':''}</td></tr>`; }).join('')}</tbody></table></div>
      ${this.staticHtml()}`; },
  brief(K){ const M=this._bm||(this._bm=new WeakMap()); if(!M.has(K)) M.set(K,skillBrief(K)); return M.get(K); },
  // the parts that do not change during a battle are made once per line-up
  staticHtml(){ const key=this.units.map(u=>u.id+':'+u.skills.map(s=>s.K.id).join(',')).join('|'); if(this._sk===key&&this._sh) return this._sh; this._sk=key;
    return this._sh=`<details style="margin-top:8px"><summary class="hint">Races, attributes and levels</summary>${heroRules()}</details>
      <details style="margin-top:4px"><summary class="hint">What each hero's skills do</summary><pre style="white-space:pre-wrap;font-size:12px">${esc([...new Set(this.units.flatMap(u=>u.skills.map(s=>s.K)))].map(skillBrief).join('\n\n'))}</pre></details>`; } };

// The game pack's beasts, NPCs, bosses and trees as skill pieces (pack-pieces.json, the same list the arena reads). They join the
// catalogue before anything is drawn. A fighter's run, attack and stand are rows of its picture in battle-art/foes.
function addPackPieces(d,list){ const have=new Set(d.cat.map(c=>c.id)), cell=(s,x)=>({src:'../'+s.file,x0:s.x0,y0:s.y0,n:s.frames,cols:s.columns,fw:s.frame_w,fh:s.frame_h,s:s.scale,ax:s.anchor_x,ay:s.anchor_y,ms:s.frame_ms,add:false,dirs:x.directions,ar:s.art_half_w,vr:s.art_half_h,ox:0,vis:s.visible_box,...(s.layout==='side_view'?{bd:1,one:1,bw:x.sheet.body_w}:{})});
  for(const x of list){ if(have.has(x.id)) continue; const s=x.sheet, a=d.atlas[x.id]=cell(s,x);
    if(x.look) a.look=x.look; for(const [k,q] of [['atk',s.attack],['stand',s.stand]]) if(q){ a[k]=x.id+k[0]; d.atlas[a[k]]=cell(q,x); if(q.hit_frame) d.atlas[a[k]].hitF=q.hit_frame; }
    d.cat.push({id:x.id,name:x.name,school:x.kind==='tree'?'Cây cối':x.kind==='npc'?'Nhân vật':'Thú triệu hồi',element:x.element,colour:x.colour,roles:x.look?['summon']:[],kind:x.kind,w:x.size[0],h:x.size[1],frames:x.frames,dirs:x.directions,desc:x.description,path:x.source,snd:'none',dkind:x.default_debuff.kind,delem:x.default_debuff.element,dwhy:x.default_debuff.from}); } }
const pieceOfLook=look=>AT[look]&&AT[look].bd&&CAT[look]?look:Object.keys(AT).find(id=>AT[id].look===look);
// ---------- world: fighters and maps from the game (battle-art: workshop/w/world.json, foes/, scenery/scenery2.*) ----------
// Fighters (beasts, special beasts, Boss Hoàng Kim, elites, mobs) are registered in CASTERS with world:1, so they work as looks in the
// arena and for summoned beasts. Random draws skip them. Their pictures are the arena's
// (battle-art/foes); each loads when first drawn. Without world.json the page works as before: no new looks, presets or map battles.
// A map battle (WORLD.fight) replaces team B by the map's mobs and, if chosen, a boss.
const WORLD={data:null,fight:null,pics:{},scen:null,CAT:{yellow:'Boss Hoàng Kim',special:'Special beast',elite:'Elite boss',mob:'Mob',beast:'Beast'},
  ROLE:{mob:{hp:0.4,atk:0.5,def:0,sk:0,range:75},beast:{hp:0.4,atk:0.5,def:0,sk:0,range:75},elite:{hp:2.8,atk:0.9,def:4,sk:2,big:1},special:{hp:3,atk:0.9,def:6,sk:1,range:110,big:1},yellow:{hp:3.4,atk:0.9,def:8,sk:3,big:1.2}},
  init(){ if(this.p) return this.p; const get=u=>fetch(u).then(r=>{ if(!r.ok) throw new Error(u+' '+r.status); return r.json(); });
    return this.p=Promise.all([get(ART+'w/world.json'),get('/battle-art/scenery/scenery2.json').catch(()=>null),get('/skills/pack-allies.json').catch(()=>[])]).then(([d,sc,al])=>{ this.data=d; this.scen=sc;
      for(const [id,u] of Object.entries(d.units)) CASTERS[id]=Object.assign({id,world:1,g:'M'},u);
      PACK_ALLIES=al; mergePresets(); this.addScen(); this.ui(); if(view==='units') UNITS.render(); }).catch(e=>{ console.warn('world',e); const el=$('#arWorld'); if(el) el.innerHTML=''; }); },
  addScen(){ if(this.scen&&SCEN&&!SCEN['w_ground_3d0ac5ab_0']){ Object.assign(SCEN,this.scen); GROUND=null; GFRONT=null; } },
  img(id){ if(!this.pics[id]){ this.pics[id]=new Image(); this.pics[id].src='/battle-art/foes/'+id+'.webp'; } return this.pics[id]; },
  map(id){ return this.data&&this.data.maps.find(m=>String(m.id)===String(id)); },
  // skills of a boss: the workshop's own attack skills of its element first, always the same ones for the same boss
  skillsOf(id,n,lv){ if(!n) return []; const u=CASTERS[id], all=ARENA.skills().filter(k=>k.type==='attack'), h=[...id].reduce((a,c)=>a*31+c.charCodeAt(0)>>>0,7);
    const own=all.filter(k=>[...(k.elements||[]),...(k.subs||[])].includes(u.el)), rest=all.filter(k=>!own.includes(k)), rot=(L,q)=>L.length?[...L.slice(q%L.length),...L.slice(0,q%L.length)]:[];
    return [...rot(own,h),...rot(rest,h>>>3)].slice(0,n).map(K=>{ const lvs=(K.tiers||[]).map((x,q)=>x&&x.length?q:-1).filter(q=>q>=0), want=tierForLevel(lv), tier=lvs.includes(want)?want:lvs.filter(q=>q<=want).pop()??lvs[0]; return {K,tier,ready:0,mp:Math.round(mpCost(K,tier)*0.5)}; }); },
  unit(id,name,lv,i,n,now){ const u=CASTERS[id], R=this.ROLE[u.cat]||this.ROLE.mob, t=Math.floor(lv/3), pt={str:t,int:t,agi:t}, hs=heroStats('nhan',lv,pt), dif=(this.fight.dif||100)/100;
    hs.hp*=R.hp*dif; hs.hpr*=Math.min(1,R.hp); hs.patk*=R.atk*dif; hs.matk*=R.atk*dif; hs.pres=Math.min(75,hs.pres+R.def); hs.mres=Math.min(75,hs.mres+R.def); if(R.range) hs.range=R.range;
    const x=u.cat==='mob'||u.cat==='beast'?ARENA.rnd(620,740):ARENA.rnd(740,800), y=Math.round(175+(i+0.5)*230/n+ARENA.rnd(-12,12));
    return {arena:1,team:'B',id:'B'+(i+1),name,mob:1,boss:R.big?1:0,big:R.big>1?R.big:0,i,x,y,home:{x,y},race:'nhan',lv,pt,hs,hp:Math.round(hs.hp),max:Math.round(hs.hp),baseMax:Math.round(hs.hp),mp:hs.mp,mpMax:Math.round(hs.mp),baseMp:Math.round(hs.mp),look:id,skills:this.skillsOf(id,R.sk,lv),
      res:Object.fromEntries(RES.map(r=>[r[0],r[0]==='phys'?hs.pres:hs.mres])),fx:{rd:{}},state:'stand',st:now,alpha:1,next:now+ARENA.rnd(200,900),face:Math.PI,stat:{dmg:0,heal:0,taken:0,healed:0,buffs:0,debuffs:0,casts:0,attacks:0,mpUsed:0,used:[0,0,0],kills:0,killLv:[]}}; },
  foes(now){ const F=this.fight, m=this.map(F.map), L=[]; for(let i=0;i<F.n;i++){ const q=m.m[i%m.m.length]; L.push([q[0],q[1]]); } if(F.boss&&CASTERS[F.boss]) L.splice(Math.floor(L.length/2),0,[F.boss,CASTERS[F.boss].name]);
    return L.map(([id,nm],i)=>this.unit(id,nm,F.lv,i,L.length,now)); },
  set(o){ if(o===null){ this.fight=null; } else { const F=this.fight||{n:4,boss:'',dif:100}; Object.assign(F,o); if(o.map){ const m=this.map(o.map); F.lv=m.lv||10; setMap(m.th); } this.fight=F; } this.ui(); ARENA.renderCfg(); ARENA.preview(); },
  ui(){ const el=$('#arWorld'); if(!el) return; if(!this.data){ el.innerHTML='<span class="hint">Loading maps…</span>'; return; } const F=this.fight, g={}; this.data.maps.forEach(m=>{ const k=m.lv?'Level '+m.lv:'Towns, sects and others'; (g[k]=g[k]||[]).push(m); });
    const by=c=>Object.values(CASTERS).filter(x=>x.world&&x.cat===c).sort((a,b)=>a.name.localeCompare(b.name,'vi'));
    el.innerHTML=`<label style="grid-column:span 2">Map battle<select data-wf="map"><option value="">Off: two hero teams</option>${Object.entries(g).map(([k,L])=>`<optgroup label="${k}">${L.map(m=>`<option value="${m.id}" ${F&&String(F.map)===String(m.id)?'selected':''}>${esc(m.n)} (${m.m.length})</option>`).join('')}</optgroup>`).join('')}</select></label>`+(F?`
      <label style="grid-column:span 2">Boss<select data-wf="boss"><option value="">No boss</option><option value="?">Random Boss Hoàng Kim</option>${['yellow','special','elite'].map(c=>`<optgroup label="${this.CAT[c]}">${by(c).map(x=>`<option value="${x.id}" ${F.boss===x.id?'selected':''}>${esc(x.name)}${x.sect?' · '+esc(x.sect):''}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <label>Mobs<input type="number" min="0" max="8" data-wf="n" value="${F.n}"></label><label>Level<input type="number" min="1" max="100" data-wf="lv" value="${F.lv}"></label>
      <label>Strength %<input type="number" min="20" max="400" step="10" data-wf="dif" value="${F.dif}"></label>
      <span class="hint" style="grid-column:1/-1">Team A fights ${esc([...new Set(this.map(F.map).m.map(q=>q[1]))].join(', '))}${F.boss&&CASTERS[F.boss]?' and the boss '+esc(CASTERS[F.boss].name):''}. Heroes with no level set get level ${F.lv}.</span>`:''); }
};
document.addEventListener('change',e=>{ const s=e.target.closest&&e.target.closest('#arWorld [data-wf]'); if(!s) return; const k=s.dataset.wf; let v=s.value;
  if(k==='map') return WORLD.set(v?{map:v}:null);
  if(k==='boss'){ if(v==='?'){ const L=Object.values(CASTERS).filter(x=>x.world&&x.cat==='yellow'); v=L[Math.floor(Math.random()*L.length)].id; } return WORLD.set({boss:v}); }
  const lim={n:[0,8],lv:[1,100],dif:[20,400]}[k]; v=Math.max(lim[0],Math.min(lim[1],Math.round(+v||0))); if(k==='n'&&!v&&!WORLD.fight.boss) v=1; WORLD.set({[k]:v}); });

// ---------- team game: rooms, turns, shop, battles on the host ----------
// Shared data: rooms/{code} (written by the host: turn, phase, settings, side life, results) and
// rooms/{code}/players/{pid} (written by that player: side, gold, heroes, owned skills and levels, shop, ready).
// Each player applies the host's results for their own heroes once (income, exp, level-ups); only the host runs the battle.
const GAME_DEF={heroes:3,shopN:5,buyMax:3,startGold:10,turns:12,life:100,income:5,winGold:2,loseGold:1,interestMax:3,reroll:2,turnExp:30,killExp:20,battleSecs:90};
const xpNeed=lv=>20+10*lv;
const sellValue=(cost,lv)=>Math.max(1,Math.floor(cost*lv*0.6));
function seedRnd(str){ let h=1779033703^str.length; for(let i=0;i<str.length;i++){ h=Math.imul(h^str.charCodeAt(i),3432918353); h=h<<13|h>>>19; } let a=h>>>0;
  return ()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
// the same rules as game_rules.js and combat-rs/src/game.rs (tests keep the three identical)
function turnGold(gold,win,c){ c=Object.assign({},GAME_DEF,c||{}); return c.income+Math.min(c.interestMax,Math.floor(gold/10))+(win?c.winGold:c.loseGold); }
function gainExp(lv,exp,gain){ exp+=gain; while(lv<100&&exp>=xpNeed(lv)){ exp-=xpNeed(lv); lv++; } return [lv,exp]; }
function shopRoll(code,pid,turn,rolls,pool,n){ const r=seedRnd(code+'|'+pid+'|'+turn+'|'+rolls), p=pool.slice(), out=[]; while(out.length<n&&p.length) out.push(p.splice(Math.floor(r()*p.length),1)[0]); return out; }
const lifeLoss=survivors=>5+2*survivors;
const GAME={pid:'',name:'',code:'',room:null,players:{},me:null,unsub:[],showing:false,msg:'',wq:Promise.resolve(),
  init(){ try{ this.pid=localStorage.getItem('ws_game_pid')||''; if(!this.pid){ this.pid='p'+Math.random().toString(36).slice(2,10); localStorage.setItem('ws_game_pid',this.pid); } this.name=localStorage.getItem('ws_game_name')||''; }catch(e){ this.pid=this.pid||'p'+Math.random().toString(36).slice(2,10); } },
  pool(){ return ARENA.skills(); },
  // every skill costs the same, as in Battle Mode
  cost(){ return 3; },
  isHost(){ return !!(this.room&&this.room.host===this.pid); },
  cfg(){ return Object.assign({},GAME_DEF,(this.room&&this.room.cfg)||{}); },
  say(t){ this.msg=t; const m=$('#gmMsg'); if(m) m.textContent=t; },
  roomCode(){ const A='ABCDEFGHJKLMNPQRSTUVWXYZ'; let c=''; for(let i=0;i<5;i++) c+=A[Math.floor(Math.random()*A.length)]; return c; },
  leave(){ for(const u of this.unsub) try{ typeof u==='function'&&u(); }catch(e){} this.unsub=[]; this.room=null; this.players={}; this.me=null; this.code=''; this.showing=false; $('#gmCv').hidden=true; this.render(); },
  watch(code){ this.code=code; this.unsub.forEach(u=>{ try{ typeof u==='function'&&u(); }catch(e){} }); this.unsub=[];
    this.unsub.push(db.doc('rooms/'+code).onSnapshot(sn=>{ this.room=sn.exists?sn.data():null; this.sync(); this.render(); },()=>this.say('Could not read the room.')));
    this.unsub.push(db.collection('rooms/'+code+'/players').onSnapshot(sn=>{ const P={}; sn.docs.forEach(d=>{ const v=d.data(); if(v&&v.pid) P[v.pid]=v; }); this.players=P;
      if(!this.me&&P[this.pid]) this.me=JSON.parse(JSON.stringify(P[this.pid])); this.sync(); this.render(); },()=>this.say('Could not read the players.'))); },
  async create(play){ if(!db){ this.say('Storage is not available in this view, so a room cannot be shared.'); return; }
    const code=this.roomCode(), num=(id,d,lo,hi)=>Math.max(lo,Math.min(hi,Math.round(+(($('#'+id)||{}).value)||d)));
    const cfg={heroes:num('gmHeroes',GAME_DEF.heroes,1,4),shopN:num('gmShopN',GAME_DEF.shopN,3,8),buyMax:num('gmBuyMax',GAME_DEF.buyMax,1,5),startGold:num('gmGold',GAME_DEF.startGold,0,99),turns:num('gmTurns',GAME_DEF.turns,1,40),life:num('gmLife',GAME_DEF.life,10,500)};
    await db.doc('rooms/'+code).set({code,host:this.pid,hostName:this.name||'Host',turn:1,phase:'setup',cfg,life:{A:cfg.life,B:cfg.life},results:[],at:Date.now()});
    this.watch(code); if(play) await this.joinAsPlayer(code); this.say('Room '+code+' is open. Share the code with the other players.'); },
  async join(code){ if(!db){ this.say('Storage is not available in this view.'); return; } code=String(code||'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,5); if(code.length!==5){ this.say('A room code has 5 letters.'); return; }
    const sn=await db.doc('rooms/'+code).get(); if(!sn.exists){ this.say('No room '+code+'.'); return; } this.watch(code); await this.joinAsPlayer(code); },
  async joinAsPlayer(code){ const ref=db.doc('rooms/'+code+'/players/'+this.pid), sn=await ref.get();
    if(sn.exists){ this.me=JSON.parse(JSON.stringify(sn.data())); this.sync(); this.render(); return; }
    const room=(await db.doc('rooms/'+code).get()).data()||{}, cfg=Object.assign({},GAME_DEF,room.cfg||{}), others=(await db.collection('rooms/'+code+'/players').get()).docs.map(d=>d.data());
    const nA=others.filter(p=>p.side==='A').length, nB=others.filter(p=>p.side==='B').length, looks=Object.keys(CASTERS).filter(id=>id!=='__hero_edit'&&!CASTERS[id].world), races=Object.keys(RACES);
    this.me={pid:this.pid,name:(this.name||'Player').slice(0,24),side:nA<=nB?'A':'B',turn:room.turn||1,ready:false,gold:cfg.startGold,skills:{},bought:0,rolls:0,shop:[],
      heroes:Array.from({length:cfg.heroes},(_,i)=>{ const race=races[Math.floor(Math.random()*races.length)]; return {race,lv:1,exp:0,pt:{str:0,int:0,agi:0},look:lookFor(race,looks,()=>Math.floor(Math.random()*1e9)),slots:['','','']}; }),at:Date.now()};
    this.me.shop=this.roll(); await this.save(true); this.render(); },
  roll(){ return shopRoll(this.code,this.pid,this.me.turn,this.me.rolls||0,this.pool().map(k=>k.id),this.cfg().shopN); },
  save(now){ if(!db||!this.me||!this.code) return Promise.resolve(); this.me.at=Date.now(); const path='rooms/'+this.code+'/players/'+this.pid;
    clearTimeout(this._st); const go=()=>{ const v=JSON.parse(JSON.stringify(this.me)); this.wq=this.wq.then(()=>db.doc(path).set(v)).catch(()=>this.say('Could not save; check your connection.')); return this.wq; };
    if(now) return go(); this._st=setTimeout(go,250); return Promise.resolve(); },
  // a new turn from the host: income, experience and level-ups for the turns not yet applied, then a fresh shop
  sync(){ const R=this.room, me=this.me; if(!R||!me) return; if(!(R.turn>me.turn)) return; const cfg=this.cfg();
    for(let t=me.turn;t<R.turn;t++){ const res=(R.results||[]).find(x=>x.turn===t); if(!res) continue; const win=res.winner===me.side;
      const interest=Math.min(cfg.interestMax,Math.floor(me.gold/10)); me.gold+=turnGold(me.gold,win,cfg);
      me.heroes.forEach((h,i)=>{ const kl=(res.kills||{})[this.pid+':'+i]||[]; [h.lv,h.exp]=gainExp(h.lv,h.exp,cfg.turnExp+kl.reduce((a,lv)=>a+cfg.killExp+2*lv,0)); h.kills=(h.kills||0)+kl.length; });
      me.log=[`Turn ${t}: ${res.winner==='draw'?'draw':win?'won':'lost'}, +${cfg.income+interest+(win?cfg.winGold:cfg.loseGold)} gold (${cfg.income} income, ${interest} interest, ${win?cfg.winGold:cfg.loseGold} ${win?'win':'battle'})`].concat(me.log||[]).slice(0,12); }
    me.turn=R.turn; me.ready=false; me.bought=0; me.rolls=0; me.shop=this.roll(); this.save(true); },
  freePts(h){ return h.lv-(h.pt.str+h.pt.int+h.pt.agi); },
  heroOf(id){ return this.me.heroes.findIndex(h=>h.slots.includes(id)); },
  locked(){ return !this.me||!this.room||this.room.phase!=='setup'||this.me.ready; },
  act(a,el){ const me=this.me, cfg=this.cfg(); if(!me) return; if(a!=='ready'&&a!=='side'&&this.locked()){ this.say(this.me.ready?'You are ready: press “Not ready” to change things.':'Wait for the next turn.'); return; }
    if(a==='buy'){ const id=el.dataset.id, K=SKILLS[id]; if(!K) return; const c=this.cost(K), lv=me.skills[id]||0;
      if(me.bought>=cfg.buyMax) return this.say('You can buy '+cfg.buyMax+' skills a turn.'); if(lv>=10) return this.say(K.name+' is already level 10.'); if(me.gold<c) return this.say('Not enough gold: '+c+' needed.');
      me.gold-=c; me.skills[id]=lv+1; me.bought++; me.shop=me.shop.map(x=>x===id?'':x);
      if(!lv){ const h=me.heroes.filter(h=>h.slots.includes('')).sort((a,b)=>a.slots.filter(Boolean).length-b.slots.filter(Boolean).length)[0]; if(h) h.slots[h.slots.indexOf('')]=id; }   // to the hero with the fewest skills
      this.say(lv?`${K.name} is now level ${lv+1}${SL_START.includes(lv+1)&&lv+1>1?' — it becomes T'+(slTier(lv+1)+1)+'!':'.'}`:`Bought ${K.name}.`); }
    else if(a==='sell'){ const id=el.dataset.id, K=SKILLS[id], lv=me.skills[id]; if(!lv) return; const g=sellValue(K?this.cost(K):3,lv); me.gold+=g; delete me.skills[id]; me.heroes.forEach(h=>h.slots=h.slots.map(x=>x===id?'':x)); this.say(`Sold ${K?K.name:id} for ${g} gold.`); }
    else if(a==='reroll'){ if(me.gold<cfg.reroll) return this.say('A new shop costs '+cfg.reroll+' gold.'); me.gold-=cfg.reroll; me.rolls=(me.rolls||0)+1; me.shop=this.roll(); }
    else if(a==='slot'){ const h=me.heroes[+el.dataset.h], j=+el.dataset.j, id=el.value; if(id) me.heroes.forEach(x=>x.slots=x.slots.map(y=>y===id?'':y)); h.slots[j]=id; }
    else if(a==='pt'){ const h=me.heroes[+el.dataset.h], k=el.dataset.k, d=+el.dataset.d; if(d>0&&this.freePts(h)<=0) return; if(d<0&&h.pt[k]<=0) return; h.pt[k]+=d; }
    else if(a==='race'){ if(me.turn!==1) return this.say('Races are chosen on turn 1.'); me.heroes[+el.dataset.h].race=el.value; }
    else if(a==='side'){ if(me.turn!==1||this.room.phase!=='setup') return this.say('Sides are chosen on turn 1.'); me.side=el.value; }
    else if(a==='ready'){ if(this.room.phase!=='setup') return; me.ready=!me.ready; }
    this.save(); this.render(); },
  // ---- host ----
  async startBattle(){ if(!this.isHost()||this.room.phase!=='setup') return; const P=Object.values(this.players), cfg={A:[],B:[]};
    for(const p of P){ (p.heroes||[]).forEach((h,i)=>{ if(!(h.slots||[]).some(Boolean)&&!h.lv) return; cfg[p.side==='B'?'B':'A'].push({race:h.race,lv:h.lv,str:h.pt.str,int:h.pt.int,agi:h.pt.agi,look:h.look,s:(h.slots||[]).slice(0,3),t:['','',''],
      sl:(h.slots||[]).map(id=>(p.skills||{})[id]||1),fixed:1,gk:p.pid+':'+i,label:String(p.name||'?').slice(0,10)+' '+(i+1)}); }); }
    if(!cfg.A.length||!cfg.B.length){ this.say('Both sides need at least one player.'); return; }
    await db.doc('rooms/'+this.code).update({phase:'battle',battleAt:Date.now()});
    this.showing=true; $('#gmCv').hidden=false; if(WORLD.fight){ WORLD.fight=null; WORLD.ui(); } ARENA.cfg=cfg; ARENA.limit=GAME_DEF.battleSecs*1000; ARENA.keepLimit=1; ARENA.onOver=()=>this.finish(); $('#arSlow').checked=false; ARENA.start(); this.render(); },
  async finish(){ const R=this.room; if(!R||!this.isHost()) return; const w=ARENA.over||'draw', kills={}, cfg=this.cfg();
    for(const u of ARENA.units) if(u.gk&&u.stat.killLv&&u.stat.killLv.length) kills[u.gk]=u.stat.killLv.slice();
    const left=t=>ARENA.units.filter(u=>u.team===t&&!u.summon&&alive(u)).length, life=Object.assign({},R.life), loss={A:0,B:0};
    if(w!=='draw'){ const l=w==='A'?'B':'A'; loss[l]=lifeLoss(left(w)); life[l]=Math.max(0,life[l]-loss[l]); }
    const results=(R.results||[]).concat([{turn:R.turn,winner:w,kills,loss,secs:Math.round(((ARENA.tEnd||performance.now())-tStart)/1000)}]).slice(-40);
    const over=life.A<=0||life.B<=0||R.turn>=cfg.turns;
    await db.doc('rooms/'+this.code).update({turn:R.turn+1,phase:over?'over':'setup',life,results,at:Date.now()}); this.render(); },
  // ---- view ----
  render(){ const box=$('#gmBody'); if(!box) return; const R=this.room, me=this.me, cfg=this.cfg();
    if(!this.code||!R){ box.innerHTML=`<div class="gm-card" style="max-width:640px"><div class="gm-row"><label>Your name<input id="gmName" maxlength="24" value="${esc(this.name)}" placeholder="Name"></label></div>
      <h4>Join a game</h4><div class="gm-row"><label>Room code<input id="gmCode" maxlength="5" style="text-transform:uppercase;width:90px" placeholder="ABCDE"></label><button class="btn pri" type="button" data-gm="join">Join</button></div>
      <h4 style="margin-top:12px">Or host a new game</h4><p class="hint">Your screen shows the battles, so keep this page open on it.</p>
      <div class="gm-row"><label>Heroes per player<input type="number" id="gmHeroes" min="1" max="4" value="${GAME_DEF.heroes}" style="width:70px"></label><label>Skills in the shop<input type="number" id="gmShopN" min="3" max="8" value="${GAME_DEF.shopN}" style="width:70px"></label><label>Buys per turn<input type="number" id="gmBuyMax" min="1" max="5" value="${GAME_DEF.buyMax}" style="width:70px"></label>
        <label>Starting gold<input type="number" id="gmGold" min="0" max="99" value="${GAME_DEF.startGold}" style="width:70px"></label><label>Turns<input type="number" id="gmTurns" min="1" max="40" value="${GAME_DEF.turns}" style="width:70px"></label><label>Side life<input type="number" id="gmLife" min="10" max="500" value="${GAME_DEF.life}" style="width:80px"></label></div>
      <div class="gm-row"><button class="btn pri" type="button" data-gm="host-play">Host and play</button><button class="btn" type="button" data-gm="host">Host only (show battles)</button></div>
      <p class="status" id="gmMsg">${esc(this.msg)}</p></div>${this.rulesHtml()}`; return; }
    const P=Object.values(this.players).sort((a,b)=>String(a.side).localeCompare(b.side)||String(a.name).localeCompare(b.name)), last=(R.results||[])[R.results.length-1];
    const head=`<div class="gm-row" style="justify-content:space-between"><div><b>Room ${esc(R.code)}</b> · turn ${Math.min(R.turn,cfg.turns)} of ${cfg.turns} · <span class="gm-tag">${R.phase==='setup'?'Set-up':R.phase==='battle'?'Battle':'Game over'}</span>
      · <span style="color:#7fc8ff">Side A life ${R.life.A}</span> · <span style="color:#ff8a8a">Side B life ${R.life.B}</span></div><button class="btn sm" type="button" data-gm="leave">Leave</button></div>
      ${last?`<p class="hint">Last battle (turn ${last.turn}): ${last.winner==='draw'?'draw':'side '+esc(last.winner)+' won'}${last.winner!=='draw'?', side '+(last.winner==='A'?'B':'A')+' lost '+(last.loss[last.winner==='A'?'B':'A'])+' life':''} in ${last.secs} s.</p>`:''}
      ${R.phase==='over'?`<p class="status"><b>${R.life.A===R.life.B?'The game ends in a draw.':'Side '+(R.life.A>R.life.B?'A':'B')+' wins the game!'}</b></p>`:''}
      <div class="gm-grid">${P.map(p=>`<div class="gm-card"><b style="color:${p.side==='A'?'#7fc8ff':'#ff8a8a'}">${esc(p.name)}</b> · side ${esc(p.side)} ${p.pid===R.host?'<span class="gm-tag">host</span>':''}<div class="hint">${(p.heroes||[]).map(h=>esc(RACES[h.race]?RACES[h.race].name:h.race)+' Lv'+h.lv).join(', ')}</div><div class="hint">${p.turn<R.turn?'updating…':p.ready?'✓ ready':'setting up…'}</div></div>`).join('')||'<p class="hint">No players yet.</p>'}</div>`;
    const host=this.isHost()?`<div class="gm-card" style="margin-top:8px"><h4>Host</h4><div class="gm-row"><button class="btn pri" type="button" data-gm="battle" ${R.phase!=='setup'?'disabled':''}>▶ Start the battle</button>
      <span class="hint">${P.filter(p=>p.ready&&p.turn===R.turn).length} of ${P.length} players ready${R.phase==='battle'?' · keep this page open and visible until the battle ends':''}</span></div></div>`:'';
    box.innerHTML=head+host+(me?this.playerHtml():'')+`<p class="status" id="gmMsg">${esc(this.msg)}</p>`+this.rulesHtml(); },
  playerHtml(){ const me=this.me, R=this.room, cfg=this.cfg(), lock=this.locked(), own=Object.keys(me.skills).filter(id=>SKILLS[id]);
    const skLine=(K,lv)=>{ const t=slTier(lv), nm=tierName(K,t); return `${esc(K.name)} <span class="gm-tag">Lv ${lv} · T${t+1}</span>${nm?` <span class="hint">${esc(nm)}</span>`:''}`; };
    const shop=(me.shop||[]).map(id=>{ if(!id) return `<div class="gm-card"><p class="hint">Bought.</p></div>`; const K=SKILLS[id]; if(!K) return ''; const c=this.cost(K), lv=me.skills[id]||0;
      return `<div class="gm-card"><h4>${esc(K.name)}</h4><div class="hint">${esc(K.type)} · ${esc((K.elements||[]).join(' + ')||'no element')}${K.atk==='melee'?' · melee':''}</div><div class="hint">${lv?'You have Lv '+lv+' → Lv '+(lv+1):'New'}: ${esc(tierLabel(K,slTier(lv+1))||'T'+(slTier(lv+1)+1))}</div>
        <button class="btn sm pri" type="button" data-gm="buy" data-id="${esc(id)}" ${lock||lv>=10?'disabled':''}>${lv?'Level up':'Buy'} · ${c} gold</button></div>`; }).join('');
    const heroes=me.heroes.map((h,i)=>{ const free=this.freePts(h), opts=j=>`<option value="">— empty —</option>`+own.map(id=>`<option value="${esc(id)}" ${h.slots[j]===id?'selected':''}>${esc(SKILLS[id].name)} (Lv ${me.skills[id]})${this.heroOf(id)>=0&&this.heroOf(id)!==i?' · hero '+(this.heroOf(id)+1):''}</option>`).join('');
      const pts=k=>`<span>${ATTR[k].name} <b>${h.pt[k]}</b></span><button class="btn sm" type="button" data-gm="pt" data-h="${i}" data-k="${k}" data-d="-1" ${lock||h.pt[k]<=0?'disabled':''} aria-label="Less ${ATTR[k].name}">−</button><button class="btn sm" type="button" data-gm="pt" data-h="${i}" data-k="${k}" data-d="1" ${lock||free<=0?'disabled':''} aria-label="More ${ATTR[k].name}">+</button>`;
      return `<div class="gm-card gm-hero"><h4>Hero ${i+1} · Lv ${h.lv} <span class="hint">(${h.exp}/${xpNeed(h.lv)} exp${h.kills?' · '+h.kills+' kills':''})</span></h4>
        <label>Race<select data-gmc="race" data-h="${i}" ${lock||me.turn!==1?'disabled':''}>${Object.entries(RACES).map(([k,r])=>`<option value="${k}" ${h.race===k?'selected':''}>${r.name} (${r.en})</option>`).join('')}</select></label>
        <div class="gm-pts">${pts('str')}${pts('int')}${pts('agi')}<span class="hint">${free} point${free===1?'':'s'} to spend</span></div>
        ${[0,1,2].map(j=>`<label>Skill ${j+1}${j===0?' (used first)':''}<select data-gmc="slot" data-h="${i}" data-j="${j}" ${lock?'disabled':''}>${opts(j)}</select></label>`).join('')}</div>`; }).join('');
    return `<h3 style="margin:14px 0 4px">You: ${esc(me.name)} · <span style="color:${me.side==='A'?'#7fc8ff':'#ff8a8a'}">side ${me.side}</span> · ${me.gold} gold · bought ${me.bought}/${cfg.buyMax} this turn</h3>
      <div class="gm-row">${me.turn===1&&R.phase==='setup'?`<label>Side<select data-gmc="side"><option value="A" ${me.side==='A'?'selected':''}>A</option><option value="B" ${me.side==='B'?'selected':''}>B</option></select></label>`:''}
        <button class="btn ${me.ready?'':'pri'}" type="button" data-gm="ready" ${R.phase!=='setup'?'disabled':''}>${me.ready?'Not ready':'✓ Ready'}</button>
        <button class="btn" type="button" data-gm="reroll" ${lock?'disabled':''}>New shop · ${cfg.reroll} gold</button>
        ${R.phase==='battle'&&!this.isHost()?'<span class="status">The battle is on the host\'s screen…</span>':''}</div>
      <h4>Shop (turn ${me.turn})</h4><div class="gm-grid">${shop||'<p class="hint">The shop is empty: no saved skills yet.</p>'}</div>
      <h4 style="margin-top:12px">Your heroes</h4><div class="gm-grid">${heroes}</div>
      <h4 style="margin-top:12px">Your skills</h4><div class="gm-grid">${own.length?own.map(id=>{ const K=SKILLS[id], lv=me.skills[id], hi=this.heroOf(id);
        return `<div class="gm-card"><div>${skLine(K,lv)}</div><div class="hint">${hi>=0?'Hero '+(hi+1):'Not given to a hero'}${lv<10?' · next T at Lv '+SL_START.find(x=>x>lv):''}</div><button class="btn sm" type="button" data-gm="sell" data-id="${esc(id)}" ${lock?'disabled':''}>Sell · +${sellValue(this.cost(K),lv)} gold</button></div>`; }).join(''):'<p class="hint">Buy skills in the shop, then give them to your heroes.</p>'}</div>
      ${(me.log||[]).length?`<details style="margin-top:8px"><summary class="hint">Your turns</summary><ul class="hint">${me.log.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`:''}`; },
  rulesHtml(){ const c=GAME_DEF, rows=Array.from({length:10},(_,i)=>{ const sl=i+1, m=slMult(sl); return `<tr><td>${sl}</td><td>T${slTier(sl)+1}</td><td>×${(m.dmg*COMBAT.level_mult(slTier(sl))).toFixed(2)}</td><td>×${m.cd.toFixed(2)}</td><td>×${m.mp.toFixed(2)}</td><td>×${m.em.toFixed(2)}</td><td>×${m.dm.toFixed(2)}</td></tr>`; }).join('');
    return `<details style="margin-top:12px"><summary class="hint">How the game works (numbers)</summary><div class="hint">
      <p>Each turn: ${c.income} gold, plus 1 per 10 gold you hold (at most ${c.interestMax}), plus ${c.winGold} for a win or ${c.loseGold} for a loss. The shop shows ${c.shopN} random skills; buy up to ${c.buyMax} a turn (3 gold each). A new shop costs ${c.reroll}. Buying a skill you own raises its level by one (up to 10). Selling gives back 60 % of its price × its level. Each hero holds 3 skills, used in order.</p>
      <p>Heroes get ${c.turnExp} exp each turn and ${c.killExp} + 2 × the victim's level for each kill. A level needs 20 + 10 × level exp and gives 1 attribute point. The losing side loses 5 + 2 per hero still standing on the winning side; the game ends when a side has no life left or after the last turn. A battle stops after ${c.battleSecs} s: the side with more HP left wins.</p>
      <div class="scroll"><table class="eltab"><thead><tr><th>Skill level</th><th>Uses</th><th>Damage and heals</th><th>Cooldown</th><th>MP cost</th><th>Buff strength</th><th>Buff length</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p>Damage includes the T's own step (×1, 1.35, 1.8, 2.4); the T also changes the animation, its pieces and its cooldown. A skill without art for a T keeps its last T's look but gets that T's strength.</p></div></details>`; } };
GAME.init();
document.addEventListener('click',e=>{ const b=e.target.closest&&e.target.closest('[data-gm]'); if(!b) return; const a=b.dataset.gm;
  const nm=$('#gmName'); if(nm){ GAME.name=nm.value.trim().slice(0,24); try{ localStorage.setItem('ws_game_name',GAME.name); }catch(_){} }
  if(a==='join') GAME.join($('#gmCode').value); else if(a==='host') GAME.create(false); else if(a==='host-play') GAME.create(true);
  else if(a==='leave') GAME.leave(); else if(a==='battle') GAME.startBattle(); else GAME.act(a,b); });
document.addEventListener('change',e=>{ const el=e.target.closest&&e.target.closest('[data-gmc]'); if(el) GAME.act(el.dataset.gmc,el); });
function heroRules(){ const stats=Object.keys(HSTAT), at=lv=>Object.fromEntries(Object.keys(RACES).map(r=>[r,heroStats(r,lv,{})]));
  const L1=at(1), L100=at(100), fmt=(k,v)=>k==='aspd'?v.toFixed(2):Math.round(v);
  return `<p class="hint" style="margin:6px 0">Each level gives 1 attribute point (level 100 = 100 points). A point raises the stats of its attribute by the same % for every race:
    ${Object.values(ATTR).map(a=>`<b>${a.name}</b> (${a.en}): ${Object.entries(a.stats).map(([k,p])=>`${HSTAT[k]} +${p}%`).join(', ')}`).join('; ')}.
    Resists stop at 75 %. Every hit can be critical: chance and critical damage come from the race, Mẫn and buffs (crits show in yellow with “!”). Cast speed above the race's own also makes cooldowns recover faster, in proportion. Physical skills (damage type Physical) use physical attack and hit physical resist; the other damage types use magic damage and magic resist; heals use magic damage. A hero uses its first skill that is ready, affordable (MP) and useful, then the second, then the third; it walks into the reach of the first attack skill that is ready — melee skills (Attack: melee in the skill settings) need 80 px, as in the skill builder; ranged skills use the hero's cast range, or the skill's own Range scaled by the hero's agility — and with no skill ready it makes normal attacks (physical, up to 200 px). Skill level follows hero level (T1 from 1, T2 from 25, T3 from 50, T4 from 75) unless set here or in the random settings. Blank fields of a hero use the random settings above the teams. MP cost = the skill's MP × (1 + 0.3 × level step).</p>
    <div class="scroll"><table class="eltab"><thead><tr><th>Stat (no points)</th>${Object.values(RACES).map(r=>`<th>${r.name}<br><span class="hint">Lv 1 → Lv 100</span></th>`).join('')}</tr></thead><tbody>
    ${stats.map(k=>`<tr><td>${HSTAT[k]}</td>${Object.keys(RACES).map(r=>`<td>${fmt(k,L1[r][k])} → ${fmt(k,L100[r][k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <ul class="hint" style="margin:6px 0 0;padding-left:18px">${Object.values(RACES).map(r=>`<li><b>${r.name}</b> (${r.en}): ${r.note}</li>`).join('')}</ul>`; }
if($('#arN')){
  $('#arN').addEventListener('change',()=>ARENA.ui());
  $('#arRand').addEventListener('click',()=>{ for(const t of ['A','B']) ARENA.cfg[t]=ARENA.cfg[t].map(()=>ARENA.slot()); ARENA.renderCfg(); ARENA.preview(); });
  $('#arGo').addEventListener('click',()=>ARENA.start());
  $('#arStop').addEventListener('click',()=>{ ARENA.paused=true; playing=false; $('#arMsg').textContent='Stopped.'; ARENA.report(); }); }
document.addEventListener('change',e=>{ const g=e.target.closest&&e.target.closest('[data-ag],[data-agt]'); if(g){ const G=ARENA.glob;
    if(g.dataset.agt){ const ty=new Set(String(G.types).split(',').filter(Boolean)); if(g.checked) ty.add(g.dataset.agt); else ty.delete(g.dataset.agt); G.types=[...ty].join(','); }
    else { const k=g.dataset.ag; G[k]=g.type==='checkbox'?(g.checked?1:''):g.type==='number'?Math.max(1,Math.min(100,+g.value||1)):g.value; }
    ARENA.saveGlob(); if(ARENA.paused) ARENA.preview(); return; } });
document.addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('[data-agreset]')){ ARENA.glob=Object.assign({},GLOB_DEF); ARENA.saveGlob(); ARENA.renderGlob(); if(ARENA.paused) ARENA.preview(); } });
document.addEventListener('change',e=>{ const el=e.target.closest&&e.target.closest('[data-ar]'); if(!el) return; const t=el.dataset.ar[0], i=+el.dataset.ar.slice(1), c=ARENA.cfg[t][i], k=el.dataset.ak;
  if(k==='s'||k==='t'){ c[k][+el.dataset.aj]=el.value; if(k==='s'){ c.t[+el.dataset.aj]=''; ARENA.renderCfg(); } } else c[k]=el.value; });
function frame(now){ requestAnimationFrame(frame);
  if(view==='skills') drawStage(now);
  if(view==='arena'&&ARENA.on){ drawStage(now); const c3=$('#arCv').getContext('2d'); c3.drawImage(cv,0,0,900,460); }
  if(view==='game'&&ARENA.on&&GAME.showing){ drawStage(now); const c4=$('#gmCv').getContext('2d'); c4.drawImage(cv,0,0,900,460); }
  if(view==='catalog'&&CATK&&CATCV&&CATCV.isConnected){ drawStage(now); const c2=CATCV.getContext('2d'); c2.drawImage(cv,0,0,CATCV.width,CATCV.height); }
  const turnG=id=>{ const a=AT[id]; return a&&a.dax?Math.floor(now/350)%a.dirs:undefined; };
  if(view==='pieces') for(const c of vis) fitDraw(c.getContext('2d'),c.dataset.id,now,c.width,c.height,false,0,'',c.matches(':hover')?turnG(c.dataset.id):undefined);
  if(dlgPiece) fitDraw(dcv.getContext('2d'),dlgPiece,now,dcv.width,dcv.height,false,0,'',turnG(dlgPiece));
  for(const c of pickVis) thumbDraw(c.getContext('2d'),c.dataset.id,now,c.width,c.height);
  if(view==='heroes'&&now-(frame.hT||0)>=50) try{ frame.hT=now; HEROES.tick(now); }catch(e){ if(!frame.hErr){ frame.hErr=1; pageError(e,'Hero pictures'); } }
  if(view==='units'&&now-(frame.uT||0)>=66) try{ frame.uT=now; for(const c of UNITS.vis) if(c.isConnected) thumbDraw(c.getContext('2d'),c.dataset.thumb,now,c.width,c.height,false,undefined,undefined,undefined,tintParse(c.dataset.tint)); }catch(e){ if(!frame.uErr){ frame.uErr=1; pageError(e,'Allies pictures'); } }
  if(view==='skills') for(const c of THUMBS) if(c.isConnected) thumbDraw(c.getContext('2d'),c.dataset.thumb,now,c.width,c.height,false,c.dataset.rot,c.dataset.mir,undefined,tintParse(c.dataset.tint));
  if($('#pick').open){ const b=$('#pbig'); if(pickSel) fitDraw(b.getContext('2d'),pickSel,now,b.width,b.height); else b.getContext('2d').clearRect(0,0,b.width,b.height);
    const ps=$('#pstage'), pc=ps.getContext('2d'); pc.drawImage(cv,0,0,cv.width,cv.height,0,0,ps.width,ps.width*cv.height/cv.width); } }
let view='skills';
// ---------- builder modes: skills or combos (the Combo maker) ----------
let BACK=null;
function setMode(m){ if(m===MODE&&$('#v-skills').dataset.mode===m) return; MODE=m; $('#v-skills').dataset.mode=m;
  const C=m==='combo';
  $('#srcSel').innerHTML=C?'<option value="cmine">My combos</option><option value="cgame">Combos from the game</option><option value="combo">All combos</option>':'<option value="mine">My skills</option><option value="game">Skills from the game</option><option value="all">All skills</option>';
  SRC=C?CBSRC:SKSRC; $('#srcSel').value=SRC; SKQ=''; $('#skq').value=''; SKPAGE=0; SKPAGE_FOR=null;
  $('#newSkill').textContent=C?'+ New combo':'+ New skill'; $('#rglItem').textContent=C?'Combo':'Skill';
  $('#lt-skills').textContent=C?'Combos':'Skills'; $('#skq').placeholder=C?'Search combos by name':'Search skills by name';
  document.querySelector('#skCard>h3').firstChild.textContent=C?'Combo':'Skill';
  applyPanels();
  if(D&&Object.keys(SKILLS).length){ const ok=W&&((W.type==='combo')===C); if(!ok){ const list=visibleSkills(); selectSkill(list[0]?.id||null,true); setLeft('skills'); } else { renderSkillList(); renderSkill(); } }
  renderBack(); }
function openIn(m,id,t){ const k=SKILLS[id]; if(!k) return;
  if(m==='combo') CBSRC=k.source==='game'?'cgame':'cmine'; else SKSRC=k.source==='game'?'game':'mine';
  selectSkill(id,true); setLeft('arena'); if(t!=null&&W){ tier=Math.min(t,(W.levels||4)-1); renderTierBar(); renderLayers(); }
  const want=m==='combo'?'#combos':'#skills';
  if(location.hash!==want) location.hash=want; else setMode(m);
  if(MODE===m){ SRC=m==='combo'?CBSRC:SKSRC; $('#srcSel').value=SRC; SKPAGE_FOR=null; renderSkillList(); }
  renderBack(); }
function renderBack(){ const b=$('#backTo'); if(MODE==='combo'&&BACK&&SKILLS[BACK.id]) b.innerHTML=`<button class="btn sm" id="goBack">← Back to ${esc(SKILLS[BACK.id].name)}</button>`; else b.innerHTML='';
  const u=$('#usedIn'); if(MODE==='combo'&&W){ const users=Object.values(SKILLS).filter(k=>k.id!==W.id&&(k.tiers||[]).some(t=>JSON.stringify(t||[]).includes('"combo":"'+W.id+'"')));
    u.innerHTML=users.length?`Still linked from ${users.length} older skill${users.length>1?'s':''} (made before combos became copies):<br>`+users.slice(0,12).map(k=>`<button data-open="${esc(k.id)}">${esc(k.name)}</button>`).join('<br>'):'Adding this combo to a skill copies it into the skill. Changes here only affect skills you add it to afterwards.'; } else u.innerHTML=''; }
document.addEventListener('click',async e=>{ if(e.target.closest('#goBack')){ if(dirty&&!(await askYes('This combo has unsaved changes. Leave them?','Leave them','Keep editing'))) return; const b=BACK; BACK=null; openIn('skill',b.id,b.tier); return; }
  const o=e.target.closest('#usedIn [data-open]'); if(o){ if(dirty&&!(await askYes('This combo has unsaved changes. Leave them?','Leave them','Keep editing'))) return; BACK=null; openIn(SKILLS[o.dataset.open].type==='combo'?'combo':'skill',o.dataset.open); return; } });
// ---------- toolbar menus ----------
$('#ribbon').querySelector('.rtabs').addEventListener('click',e=>{ const t=e.target.closest('[data-rt]'); if(t) openMenu(t.getAttribute('aria-expanded')==='true'?null:t.dataset.rt); });
function openMenu(k){ $('#ribbon').querySelectorAll('[data-rt]').forEach(b=>b.setAttribute('aria-expanded',b.dataset.rt===k)); $('#ribbon').querySelectorAll('[data-rp]').forEach(p=>p.hidden=p.dataset.rp!==k); }
// a click elsewhere, a button of the File menu or Esc closes the menu
document.addEventListener('click',e=>{ if(!e.target.closest('#ribbon')||e.target.closest('[data-rp=file] button:not(#delSkill)')||e.target.closest('.rquick,#newSkill')) openMenu(null); if(!e.target.closest('#navMore')||e.target.closest('#navMore a')) $('#navMore').open=false; });
addEventListener('keydown',e=>{ if(e.key==='Escape'){ openMenu(null); $('#navMore').open=false; } });
function rbSize(){ const h=$('#ribbon').getBoundingClientRect().height; document.documentElement.style.setProperty('--rbh',Math.ceil(h)+'px'); }
addEventListener('resize',rbSize);
// ---------- panels: hide from View, fold from their title ----------
const PANELS=[['filters','Element filters'],['battle','Battle settings'],['skill','Skill details'],['dmg','Damage and balance'],['fx','Status effects'],['inst','Instinct check'],['level','Level pieces']];
const COMBO_OFF=['dmg','inst']; // not used for combos
let PHIDE={}, PFOLD={}; try{ PHIDE=JSON.parse(localStorage.getItem('ws_hide')||'{}'); PFOLD=JSON.parse(localStorage.getItem('ws_fold')||'{}'); }catch(e){}
function savePanels(){ try{ localStorage.setItem('ws_hide',JSON.stringify(PHIDE)); localStorage.setItem('ws_fold',JSON.stringify(PFOLD)); }catch(e){} }
function applyPanels(){ PANELS.forEach(([k])=>{ const el=document.querySelector(`[data-panel="${k}"]`); if(!el) return; const off=MODE==='combo'&&COMBO_OFF.includes(k);
    el.classList.toggle('vhide',!!PHIDE[k]||off); if(el.classList.contains('card')) el.classList.toggle('folded',!!PFOLD[k]); const f=el.querySelector(':scope>h3 .fold'); if(f){ f.textContent=PFOLD[k]?'▸':'▾'; f.setAttribute('aria-expanded',!PFOLD[k]); } });
  $('#viewChecks').innerHTML=PANELS.map(([k,l])=>{ const off=MODE==='combo'&&COMBO_OFF.includes(k); return `<label${off?' title="Not used for combos"':''}><input type="checkbox" data-vp="${k}" ${PHIDE[k]?'':'checked'} ${off?'disabled':''}> ${l}</label>`; }).join('');
  $('#rgLevel').querySelectorAll('#copyPrev,#levelCombo').forEach(b=>b.classList.toggle('vhide',MODE==='combo'));
  rbSize(); }
$('#viewChecks').addEventListener('change',e=>{ const k=e.target.dataset.vp; if(!k) return; PHIDE[k]=!e.target.checked; savePanels(); applyPanels(); });
$('#vArt').addEventListener('click',()=>{ ['filters','battle','dmg','fx','inst'].forEach(k=>PHIDE[k]=true); PFOLD.skill=true; PFOLD.level=false; savePanels(); applyPanels(); });
$('#vAll').addEventListener('click',()=>{ PHIDE={}; PFOLD={}; savePanels(); applyPanels(); });
document.querySelectorAll('.card[data-panel]').forEach(c=>{ const h=c.querySelector(':scope>h3'); if(!h) return; const b=document.createElement('button'); b.type='button'; b.className='fold'; b.title='Fold or unfold this panel'; h.appendChild(b);
  b.addEventListener('click',()=>{ const k=c.dataset.panel; PFOLD[k]=!PFOLD[k]; savePanels(); applyPanels(); }); });
rbSize();
applyPanels();
function route(){ const h=location.hash.slice(1);
  // switching between Skill builder and Combo maker with unsaved changes: ask first, stay put if the answer is no
  if(!['pieces','tiers','elements','catalog','arena','game','units','heroes'].includes(h)){ const m=h==='combos'?'combo':'skill';
    if(view==='skills'&&m!==MODE&&dirty&&W&&!route.ok){ history.replaceState(null,'',MODE==='combo'?'#combos':'#skills');
      askYes(`The ${MODE==='combo'?'combo':'skill'} "${W.name||''}" has unsaved changes. Leave them?`,'Leave them','Keep editing').then(y=>{ if(y){ route.ok=true; location.hash=m==='combo'?'#combos':'#skills'; } }); return; }
    route.ok=false; }
  const was=view; view=['pieces','tiers','elements','catalog','arena','game','units','heroes'].includes(h)?h:'skills';
  // show the chosen page first: a page that fails to draw must not keep you on the old one
  ['skills','catalog','elements','pieces','tiers','arena','game','units','heroes'].forEach(x=>{ $('#v-'+x).hidden=x!==view; const a=$('#nv-'+x); if(x===view&&!(x==='skills'&&h==='combos')) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');});
  if(view==='skills'&&h==='combos') $('#nv-combos').setAttribute('aria-current','page'); else $('#nv-combos').removeAttribute('aria-current');
  const step=(what,fn)=>{ try{ fn(); }catch(e){ pageError(e,what); } };
  if(was==='arena'&&view!=='arena') step('Arena',()=>ARENA.stop());
  if(was==='catalog'&&view!=='catalog'){ CATK=null; CATCV=null; }
  if(view==='game') step('Team game',()=>GAME.render());
  if(view==='arena'&&D) step('Arena',()=>ARENA.ui());
  if(view==='skills') step(h==='combos'?'Combo maker':'Skill builder',()=>setMode(h==='combos'?'combo':'skill'));
  if(view==='elements'&&D) step('Elements',()=>{ elFormFill(); renderElPanel(); renderSubPanel(); });
  if(view==='catalog'&&D) step('Skill catalogue',()=>renderCatalog());
  if(view==='units'&&D) step('Allies & NPCs',()=>UNITS.render());
  if(view==='heroes') step('Heroes',()=>HEROES.render());
  if(D&&view==='pieces') step('Piece catalogue',()=>filt());
  if(D&&view==='skills'&&W) step('Skill builder',()=>play(curLayers())); }
// a page error shows in a red bar at the top (with the message to report), instead of failing silently
function pageError(e,where){ try{ console.error(where||'',e); let b=document.getElementById('errBar'); if(!b){ b=document.createElement('div'); b.id='errBar';
    b.style.cssText='position:fixed;left:0;right:0;top:0;z-index:9999;background:#7a1d1d;color:#fff;font:13px/1.4 system-ui,sans-serif;padding:8px 40px 8px 12px;white-space:pre-wrap';
    b.innerHTML='<button aria-label="Close" style="position:absolute;right:8px;top:4px;background:none;border:0;color:#fff;font-size:20px;cursor:pointer">×</button><span></span>'; b.querySelector('button').onclick=()=>b.remove(); document.body.appendChild(b); }
  const st=String(e&&e.stack||'').split('\n').slice(1,3).map(x=>x.trim()).join(' | ');
  b.querySelector('span').textContent=(where?where+': ':'')+(e&&e.message||String(e))+(st?'\n'+st:''); }catch(_){} }
addEventListener('error',ev=>pageError(ev.error||ev.message,'Page'));
addEventListener('unhandledrejection',ev=>pageError(ev.reason,'Page'));
addEventListener('hashchange',route);
// ---------- skill catalogue ----------
let KT=[], ktShown=0;
function ktList(){ const src=$('#ktSrc').value, sch=$('#ktSch').value, el=$('#ktEl').value, q=$('#ktQ').value.trim().toLowerCase();
  return Object.values(SKILLS).filter(k=>k.type!=='beast'&&(src==='all'||(src==='combo'?k.type==='combo':src==='game'?(k.source==='game'&&k.type!=='combo'):(!k.source&&k.type!=='combo')))
    &&(!sch||k.school===sch)&&(!el||(k.elements||[]).includes(el)||(k.subs||[]).includes(el))
    &&(!q||[k.name,k.han,k.school,k.id,JSON.stringify(k.tiers||[]).match(/P\d{3}/g)?.join(' ')].join(' ').toLowerCase().includes(q)))
    .sort((a,b)=>String(a.school||'~').localeCompare(String(b.school||'~'))||String(a.name).localeCompare(String(b.name))); }
function levelPieces(k,t){ syncCombos(); const ls=expandCombos(clone(((k.tiers||[])[t])||[])), main=[], rest=[];
  const walk=(a,top)=>(a||[]).forEach(L=>{ if(!L||!L.p) return; (top&&!['cast','aura'].includes(moveKind(L))?main:rest).push(L.p); walk(L.hit,false); });
  walk(ls,true); return [...new Set([...main,...rest])]; }
function ktThumb(cvs,k,t){ const c=cvs.getContext('2d'), W2=cvs.width, H2=cvs.height; const ps=levelPieces(k,t);
  const draw=()=>{ c.fillStyle='#050605'; c.fillRect(0,0,W2,H2); if(!ps.length){ c.fillStyle='#777'; c.font='14px system-ui'; c.fillText('No pieces in this level',16,28); return; }
    const big=document.createElement('canvas'); big.width=Math.round(W2*0.62); big.height=H2; fitDraw(big.getContext('2d'),ps[0],0,big.width,big.height,true); c.drawImage(big,0,0);
    ps.slice(1,4).forEach((p,i)=>{ const sm=document.createElement('canvas'); sm.width=Math.round(W2*0.36); sm.height=Math.round(H2/3)-4; fitDraw(sm.getContext('2d'),p,0,sm.width,sm.height,true); c.drawImage(sm,Math.round(W2*0.63),i*Math.round(H2/3)+2); });
    c.fillStyle='rgba(255,255,255,.55)'; c.font='12px system-ui'; c.fillText(ps.slice(0,4).join(' · ')+(ps.length>4?' +'+(ps.length-4):''),8,H2-8); };
  let left=ps.slice(0,4).length; draw(); ps.slice(0,4).forEach(p=>{ const im=img(p); if(!im.complete) im.addEventListener('load',()=>{ if(--left>=0) draw(); },{once:true}); }); }
function ktCard(k){ const n=k.type==='combo'?1:Math.min(4,k.levels||4), el=(k.elements||[]).concat(k.subs||[]);
  return `<article class="kc" data-kid="${esc(k.id)}" data-t="0"><canvas width="450" height="220"></canvas>
   <div class="kt"><b>${ICONS.html(k.icon,30)}${esc(k.name||'(unnamed)')}</b><span class="km">${esc(k.han||'')}</span></div>
   <div class="km"><code class="kid">${esc(k.id)}</code> · ${k.source==='game'?'From the game'+(k.school?' · '+esc(k.school):''):'Yours'} · ${esc(k.type)}${el.length?' · '+esc(el.join(', ')):''}${k.realm?' · '+esc(k.realm):''}</div>
   <div class="kl">${n>1?Array.from({length:n},(_,i)=>`<button class="btn sm" data-lv="${i}" aria-pressed="${i===0}">T${i+1}</button>`).join(''):''}
    <button class="btn sm pri" data-start="1">▶ Start</button><button class="btn sm" data-kedit="1">Edit</button></div>
   <div class="km" data-ktext>${esc(((k.text||[])[0])||'')}</div></article>`; }
function renderCatalog(){ if(!$('#ktSch').options.length||$('#ktSch').options.length<2){ const S=[...new Set(Object.values(SKILLS).map(k=>k.school).filter(Boolean))].sort(); $('#ktSch').innerHTML='<option value="">All schools</option>'+S.map(x=>`<option>${esc(x)}</option>`).join(''); }
  $('#ktEl').innerHTML='<option value="">All elements</option>'+[...CFG.elements.map(e=>e.id),...CFG.subs.map(x=>x.id)].map(x=>`<option ${$('#ktEl').value===x?'selected':''}>${esc(x)}</option>`).join('');
  KT=ktList(); ktShown=0; PAGER.reset('kt'); ktMore(); }
function ktMore(){ const add=PAGER.slice('kt',KT); ktShown=KT.length; PAGER.draw('kt',KT.length,['ktPager','ktPager2']); $('#ktGrid').innerHTML=add.map(ktCard).join('');
  add.forEach(k=>{ const card=$('#ktGrid').querySelector(`[data-kid="${CSS.escape(k.id)}"]`); if(card) ktThumb(card.querySelector('canvas'),k,0); });
  $('#ktCount').textContent=`${KT.length} shown`; $('#ktMore').hidden=ktShown>=KT.length; }
['#ktSrc','#ktSch','#ktEl'].forEach(x=>$(x).addEventListener('change',renderCatalog)); $('#ktQ').addEventListener('input',()=>{ clearTimeout(ktMore.t); ktMore.t=setTimeout(renderCatalog,250); });
$('#ktMore').addEventListener('click',ktMore);
PAGER.on.kt=()=>ktMore();
$('#ktGrid').addEventListener('click',async e=>{ const card=e.target.closest('.kc'); if(!card) return; const k=SKILLS[card.dataset.kid]; if(!k) return;
  const lb=e.target.closest('button[data-lv]');
  if(lb){ card.dataset.t=lb.dataset.lv; card.querySelectorAll('button[data-lv]').forEach(b=>b.setAttribute('aria-pressed',b===lb)); card.querySelector('[data-ktext]').textContent=((k.text||[])[+lb.dataset.lv])||'';
    if(CATCV===card.querySelector('canvas')){ CATT=+lb.dataset.lv; play(k.tiers[CATT]||[]); } else ktThumb(card.querySelector('canvas'),k,+lb.dataset.lv); return; }
  if(e.target.closest('button[data-start]')){ document.querySelectorAll('.kc.playing').forEach(x=>{ x.classList.remove('playing'); const kk=SKILLS[x.dataset.kid]; if(kk&&x!==card) ktThumb(x.querySelector('canvas'),kk,+x.dataset.t); });
    card.classList.add('playing'); CATK=k; CATT=+card.dataset.t||0; CATCV=card.querySelector('canvas'); play(k.tiers[CATT]||[]); return; }
  if(e.target.closest('button[data-kedit]')){ if(dirty&&!(await askYes('The skill open in the builder has unsaved changes. Leave them?','Leave them','Keep editing'))) return; CATK=null; CATCV=null; BACK=null; openIn(k.type==='combo'?'combo':'skill',k.id,+card.dataset.t||0); } });
$('#f_hear').addEventListener('click',()=>{ const v=$('#f_snd').value; playSnd(v||(dlgPiece&&SNDDEF[dlgPiece]),1,true); });
$('#pgrid').addEventListener('click',e=>{ const b=e.target.closest('[data-hear]'); if(b) playSnd(pieceSnd(b.dataset.hear),1,true); });
$('#sndOn').addEventListener('change',e=>{ AUD.on=e.target.checked; });
$('#sndVol').addEventListener('input',e=>{ AUD.vol=+e.target.value; });
addEventListener('pointerdown',()=>audioCtx(),{once:true});
let CATK=null, CATT=0, CATCV=null; const SK0=()=>(view==='catalog'&&CATK)?CATK:W, T0=()=>(view==='catalog'&&CATK)?CATT:tier;
VOICE_OF=()=>{ const k=SK0(); return (view==='skills'||view==='catalog')&&k&&k.voice?k.voice:null; };
POSE_OF=()=>(SK0()&&SK0().pose)||'cast';
CD_OF=()=>cdOf(SK0(),T0());
DMG_OF=()=>{ const K=SK0(), ins=BS.inst; let m=1; if(ins&&K){ if((K.elements||[]).includes(ins)) m=CFG.rules.main.dmg; else if((K.subs||[]).includes(ins)) m=CFG.rules.sub.dmg; } return {power:(K&&+K.power)||100,lv:T0()||0,inst:m,dtype:skillDtype(K),fx:(K&&K.fx)||{},buffs:(K&&K.buffs)||[],sid:(K&&K.id)||''}; };
function skillDtype(k){ if(!k) return 'phys'; if(k.dtype&&k.dtype!=='auto') return k.dtype; const s=(k.subs||[]).find(x=>DTYPES[x]); if(s) return s; const e=(k.elements||[]).find(x=>DTYPES[x]); return e||'phys'; }
function typeName(t){ return t==='phys'?'Physical (no element)':({ice:'Ice',fire:'Fire',light:'Lightning',poison:'Poison'})[t]||t; }
function typeOptions(sel,autoLabel){ const ids=[...CFG.elements.map(e=>e.id),...CFG.subs.map(x=>x.id),'phys']; const extra=sel&&sel!=='auto'&&!ids.includes(sel)?[sel]:[]; return `<option value="${autoLabel[0]}" ${!sel||sel===autoLabel[0]?'selected':''}>${esc(autoLabel[1])}</option>`+[...ids,...extra].map(x=>`<option value="${esc(x)}" ${sel===x?'selected':''}>${esc(typeName(x))}</option>`).join(''); }
function battleUI(){ const sv=k=>{ try{ return localStorage.getItem('ws_b_'+k); }catch(e){ return null; } };
  [['beh','bBeh'],['hp','bHp'],['rmin','bRmin'],['rmax','bRmax'],['atk','bAtk'],['aspd','bAspd'],['hpr','bHpr'],['mp','bMp'],['mpr','bMpr'],['crit','bCrit'],['critd','bCritD']].forEach(([k,id])=>{ const v=sv(k); if(v!=null) $('#'+id).value=v; });
  const fill=()=>{ const cur=$('#bInst').value||sv('inst')||''; $('#bInst').innerHTML='<option value="">None</option>'+CFG.elements.map(e=>`<option value="${esc(e.id)}">${esc(e.id)} ${esc(e.han||'')}</option>`).join('')+CFG.subs.map(e=>`<option value="${esc(e.id)}">${esc(e.id)} (sub type)</option>`).join(''); $('#bInst').value=cur; };
  fill(); battleUI.fill=fill; read(); resetTargets();
  function read(){ BS.beh=$('#bBeh').value; BS.hp=Math.max(1,+$('#bHp').value||1000); BS.rmin=Math.min(75,Math.max(0,+$('#bRmin').value||0)); BS.rmax=Math.min(75,Math.max(BS.rmin,+$('#bRmax').value||0)); BS.atk=Math.max(1,+$('#bAtk').value||100); BS.crit=Math.max(0,Math.min(100,+$('#bCrit').value||0)); BS.critd=Math.max(100,+$('#bCritD').value||200); BS.aspd=Math.max(0,+$('#bAspd').value||0); { const f=atkFrames(); $('#bAspdOut').textContent=`${f} frames per attack · ${(18/f).toFixed(2)} attacks per second · one every ${Math.round(f*1000/18)} ms`; } BS.hpRegen=Math.max(0,+$('#bHpr').value||0); BS.mp=Math.max(0,+$('#bMp').value||0); BS.mpRegen=Math.max(0,+$('#bMpr').value||0); BS.inst=$('#bInst').value; }
  ['bBeh','bHp','bRmin','bRmax','bAtk','bAspd','bInst','bHpr','bMp','bMpr','bCrit','bCritD'].forEach(id=>$('#'+id).addEventListener('change',()=>{ read(); try{ localStorage.setItem('ws_b_'+({bBeh:'beh',bHp:'hp',bRmin:'rmin',bRmax:'rmax',bAtk:'atk',bAspd:'aspd',bInst:'inst',bHpr:'hpr',bMp:'mp',bMpr:'mpr',bCrit:'crit',bCritD:'critd'}[id]),$('#'+id).value); }catch(e){} if(id==='bHp'||id==='bRmin'||id==='bRmax'||id==='bMp') resetTargets(); if(id==='bAtk'||id==='bAspd') renderDmg(); if(id==='bBeh') TG.forEach(q=>q.goal=null); }));
  { let c=null; try{ c=localStorage.getItem('ws_cont'); }catch(e){} if(c!=null) $('#cont').checked=c==='1'; $('#loopLab').hidden=$('#cont').checked; }
  $('#cont').addEventListener('change',()=>{ try{ localStorage.setItem('ws_cont',$('#cont').checked?'1':'0'); }catch(e){} $('#loopLab').hidden=$('#cont').checked; if(W) play(curLayers()); });
  $('#bReset').addEventListener('click',()=>{ read(); resetTargets(); STAT.dmg=0; STAT.hits=0; STAT.per={}; STAT.kills=0; STAT.dot=0; STAT.heal=0; STAT.hot=0; STAT.healHits=0; STAT.regen=0; showStat(); });
  const setCount=n=>{ n=Math.max(1,Math.min(20,n|0)); while(TG.length<n) addEnemy(); while(TG.length>n) removeEnemy(); $('#bCount').textContent=TG.length; try{ localStorage.setItem('ws_b_count',TG.length); }catch(e){} };
  $('#bMore').addEventListener('click',()=>setCount(TG.length+1)); $('#bLess').addEventListener('click',()=>setCount(TG.length-1));
  { let c=3; try{ c=+localStorage.getItem('ws_b_count')||3; }catch(e){} setCount(c); }
  setInterval(()=>{ if(view!=='skills') return; const now=performance.now();
    $('#bTargets').innerHTML=TG.map((q,k)=>`<div>#${k+1} · ${q.state==='die'||q.state==='gone'?'defeated':Math.max(0,Math.round(q.hp))+' HP · '+Math.round(q.mp||0)+' MP'} · resist ${RES.map(([k,n,c])=>{ const r=resOf(q,k,now), low=buffSum(q,'res',now,k)<0; return `<span style="color:${c}">${n} ${r}%${low?' ↓':''}</span>`; }).join(', ')}</div>`).join(''); },400); }
ATK_OF=()=>({kind:(SK0()&&SK0().atk)||'range',range:(SK0()&&SK0().range)||400});
function initCasters(){ (D.casters||[]).forEach(c=>CASTERS[c.id]=c); setTimeout(initAllies,0); (D.enemies||[]).forEach(c=>{ ENEMIES[c.id]=c; enemyImg(c.id); });
  $('#caster').innerHTML='<option value="">Stick figure</option>'+(D.casters||[]).map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
  let pick='C09', rw='1'; try{ const v=localStorage.getItem('ws_caster'); if(v!==null) pick=v; rw=localStorage.getItem('ws_relwait')??'1'; }catch(e){}
  HLOOK.init().then(()=>HLOOK.sync()).catch(e=>console.warn('hero looks',e)); if(pick&&/^H\d+$/.test(pick)) CASTERS[pick]=CASTERS[pick]||{id:pick,hero:1,fw:1,fh:1,ax:0,ay:0,acts:{stand:{n:1,row:0}}};
  if(pick&&!CASTERS[pick]) pick=''; curCaster=pick; $('#caster').value=pick; $('#relWait').checked=rw==='1'; if(pick) casterImg(pick); }
$('#caster').addEventListener('change',e=>{ curCaster=e.target.value; if(curCaster) casterImg(curCaster); try{ localStorage.setItem('ws_caster',curCaster); }catch(err){} if(W) play(curLayers()); });
$('#walkIn').addEventListener('change',()=>{ if(W) play(curLayers()); });
$('#relWait').addEventListener('change',e=>{ try{ localStorage.setItem('ws_relwait',e.target.checked?'1':'0'); }catch(err){} if(W) play(curLayers()); });
SND_PACK_URL=ART+'sounds.json';
addEventListener('beforeunload',e=>{ if(dirty){ e.preventDefault(); e.returnValue=''; } });

Promise.all([fetch(ART+'data.json').then(r=>{ if(!r.ok) throw new Error('data.json '+r.status); return r.json(); }),fetch(ART+'east.json').then(r=>r.ok?r.json():{}).catch(()=>({})),fetch('/skills/pack-pieces.json').then(r=>r.ok?r.json():[]).catch(()=>[])]).then(([d,ea,pk])=>{ EAST=ea; addPackPieces(d,pk);
  D=d; AT=d.atlas; GHIT=d.hits||{}; SCEN=d.scenery||null; WORLD.addScen(); WORLD.init(); GROUND=null; GFRONT=null; initCasters(); battleUI(); loadCombatWasm(ART+'combat.wasm').then(ok=>{ const h=$('#bRules'); if(h) h.textContent=ok?'Combat rules: Rust (combat.wasm).':'Combat rules: JavaScript (add combat.wasm built from combat-rs to run the Rust version).'; }); d.cat.forEach(c=>{CAT[c.id]=c; if(c.snd) SNDDEF[c.id]=c.snd;}); (d.sounds||[]).forEach(x=>SNDS[x.id]=x);
  const schools=[...new Set(d.cat.map(c=>c.school||'Shared / other'))].sort();
  const cols=[...new Set(d.cat.map(c=>c.colour))].sort();
  $('#fs').innerHTML='<option value="">All classes</option>'+schools.map(s=>`<option>${esc(s)}</option>`).join('');
  $('#fk').innerHTML=$('#pkind').innerHTML='<option value="">All kinds</option>'+KINDS.map(s=>`<option>${s}</option>`).join('');
  $('#pkind').insertAdjacentHTML('afterbegin','<option value="__ally">Allies: summon a unit</option>');
  $('#f_kind').innerHTML=KINDS.map(s=>`<option>${s}</option>`).join(''); syncUpr();
  $('#fc').innerHTML=$('#pc').innerHTML='<option value="">All colours</option>'+cols.map(s=>`<option>${esc(s)}</option>`).join('');
  fillElFilter();
  tiersTable(); fromBuiltIn(); try{ const f=JSON.parse(localStorage.getItem('ws_filter')||'null'); if(f){ curEl=f[0]||''; curSub=f[1]||''; } }catch(e){} selectFilter(curEl,curSub);
  route(); requestAnimationFrame(frame);
  connect();
}).catch(e=>{ console.error(e); $('#dbst2').textContent='The effect pictures could not be loaded from the server ('+(e.message||e)+'). Reload the page to try again.'; });

// ---------- storage ----------
async function connect(){ try{
  const d=await WS_SERVER.db();
  db=d; const timer=setTimeout(()=>{$('#dbst2').textContent='Saved skills are slow to load; showing the starting set for now.';},10000);
  let gotK=false, dbK={}; const builtK=clone(SKILLS);
  const apply=()=>{ if(!gotK) return; clearTimeout(timer);
    const seeded=Object.keys(dbK).length>0; fromDb=seeded;
    SKILLS=Object.assign({},dbK); syncCombos();
    Object.values(SKILLS).forEach(k=>{ if(!k.elements){ const ce=CLASS_EL[k.sect]; k.elements=ce?ce[0].slice():[]; k.subs=ce?ce[1].slice():[]; } if(!k.subs) k.subs=[]; });
    if(dirty&&W&&!SKILLS[W.id]) SKILLS[W.id]=clone(W);
    if(!dirty){ const t=tier; const keep=curSkillId; renderEls(); renderSkillList(); if(keep&&SKILLS[keep]){ selectSkill(keep,true); tier=Math.min(t,(W.levels||4)-1); renderTierBar(); renderLayers(); } else selectFilter(curEl,curSub); }
    else renderSkillList();
    $('#dbst2').textContent=`${Object.keys(SKILLS).length} skill${Object.keys(SKILLS).length===1?'':'s'}.`; if(view==='catalog'&&!CATK) renderCatalog(); };
  db.doc('config/heroes').onSnapshot(snap=>{ HLOOK.fromDb=snap.exists; HLOOK.saved=snap.exists?((snap.data()||{}).list||{}):{}; if(HLOOK.meta) HLOOK.sync(); if(view==='heroes'&&!HEROES.dirty&&!(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#hedit'))) HEROES.render(); }, ()=>{});
  db.doc('config/allies').onSnapshot(snap=>{ ALLY_DOC=snap.exists?(snap.data()||{}):{}; mergePresets(); if(view==='units'&&!(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#ugrid'))) UNITS.render(); }, ()=>{});
  db.doc('config/idmap').onSnapshot(snap=>{ if(snap.exists){ const v=snap.data(); remapIds(v&&v.map||{}); } }, ()=>{});
  db.doc('config/elements').onSnapshot(snap=>{ if(snap.exists){ const v=snap.data(); CFG=Object.assign(clone(DEFCFG),v); } syncTypes(); fillElFilter(); if(battleUI.fill) battleUI.fill(); renderEls(); if(W&&!dirty){ renderSkEls(); renderInst(); } }, ()=>{});
  db.collection('skills').onSnapshot(snap=>{ if(snap.metadata&&snap.metadata.fromCache&&!snap.docs.length) return;
    dbK={}; snap.docs.forEach(s=>{ const v=s.data(); dbK[v.id||s.id]=Object.assign({},v,{id:v.id||s.id}); }); LIVEK=dbK;
    gotK=true; apply(); if(view==='units'&&!(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#ugrid'))) UNITS.render(); }, ()=>{ $('#dbst2').textContent='Could not load saved skills; showing the starting set.'; });
  db.collection('pieces').onSnapshot(snap=>{ snap.docs.forEach(s=>{EDITS[s.id||(s.ref&&s.ref.id)]=s.data();}); syncPdmg(); fillElFilter(); { const ne=Object.values(EDITS).filter(isEd).length, nd=Object.keys(PDMG).length; $('#dbst').textContent=`${ne} piece${ne===1?'':'s'} edited so far${nd?`, ${nd} with catalogue damage`:''}. Click Edit on any card to add a name, tags, notes, damage defaults, or mark it not usable.`; } if(view==='pieces') renderCards(); }, ()=>{});
}catch(e){ $('#dbst').textContent=$('#dbst2').textContent='The saved skills could not be loaded: '+(e.message||e)+'. Reload the page to try again.'; } }
// ---------- publishing: put the open skill into Battle Mode ----------
const PUB={on:{},builtIn:new Set(),loaded:false,run:0,texts:null,sent:null,stop:null,
  async load(){ try{ const r=await WS_SERVER.published(); this.on=Object.fromEntries(r.published.map(x=>[x.id,x])); this.builtIn=new Set(r.builtIn); this.loaded=true; renderPub(); renderSkillList(); }catch(e){ console.warn('published skills',e); } },
  // the icon the skill picked, cut out of the icon sheet as a small PNG
  async icon(k){ await ICONS.init(); const o=k.icon&&ICONS.by[k.icon]; if(!o) return null; const im=new Image(); im.src=ART+'ic/'+ICONS.sheet; await im.decode();
    const c=document.createElement('canvas'); c.width=c.height=36; c.getContext('2d').drawImage(im,o.x,o.y,36,36,0,0,36,36); return c.toDataURL('image/png'); },
  err(list){ $('#pubErr').innerHTML=list.map(x=>`<li>${esc(x)}</li>`).join(''); },
  async open(){ if(!W||W.type==='combo') return; if((dirty||UNSAVED.has(W.id))&&!await saveSkill()) return;
    this.id=W.id; this.texts=null; $('#pubT').textContent='Publish '+(W.name||W.id); $('#pubBody').hidden=true; if(!this.loaded) await this.load();
    // a skill already in games has its numbers: balancing starts off, so a small edit keeps them
    const old=!!this.on[W.id]; $('#pubBal').checked=$('#pubCd').checked=!old; $('#pubBalHint').textContent=old?'Already in games, so its numbers stay as saved. Turn this on after a big change.':'New skill: its damage is brought near the skills in games now.'; $('#pubOff').hidden=!this.on[W.id];
    $('#pubOff').textContent=this.builtIn.has(W.id)?'Go back to the built-in version':'Take out of the game'; $('#pub').showModal(); this.check(); },
  ticks(){ const balance=$('#pubBal').checked; $('#pubCd').disabled=!balance; return {balance,cooldowns:balance&&$('#pubCd').checked}; },
  async check(){ const run=++this.run; this.halt(); const stop=this.stop=new AbortController(); this.err([]); $('#pubGo').disabled=true;
    const from=Date.now(), say=()=>{ $('#pubWait').textContent=`Playing test fights against the skills in games now… ${Math.round((Date.now()-from)/1000)} s (usually under a minute)`; }; say(); const clock=setInterval(say,1000);
    try{ const r=await WS_SERVER.check(this.id,this.ticks(),stop.signal); if(run!==this.run) return; this.show(r); $('#pubWait').textContent=''; $('#pubGo').disabled=false; }
    catch(e){ if(run!==this.run) return; $('#pubBody').hidden=true; $('#pubWait').textContent=e.code==='SKILL_UNPLAYABLE'?'The game cannot play this skill yet:':'The check did not work:'; this.err(e.message.split('\n')); }
    finally{ clearInterval(clock); } },
  halt(){ if(this.stop) this.stop.abort(); this.stop=null; },
  show(r){ const MAX=2.5, x=v=>v.toFixed(v<10?1:0)+'×', sec=v=>+v.toFixed(1)+' s';
    const bar=v=>`<td>${x(v)}<span class="meter"><i style="width:${Math.min(100,v/MAX*100)}%"></i><s style="left:${100/MAX}%" title="usual"></s></span></td>`;
    $('#pubTiers').innerHTML=r.tiers.map((t,i)=>{ const name=`<td><b>T${i+1}</b></td>`;
      if(!t.filled) return `<tr>${name}<td colspan="5" class="status">${i?'Empty: plays the level below':'Empty: this level does nothing'}</td></tr>`;
      const cd=Math.abs(t.cd-t.cd_saved)>0.005?`${sec(t.cd)} <span class="status">was ${sec(t.cd_saved)}</span>`:sec(t.cd)+(t.cd_hint!=null&&Math.abs(t.cd_hint-t.cd)>=1?` <span class="status">suggested ${sec(t.cd_hint)}</span>`:'');
      return `<tr>${name}${t.one==null?'<td colspan="2" class="status">Not compared by damage</td>':bar(t.one)+bar(t.group)}<td${t.one!=null&&(t.win<0.35||t.win>0.65)?' class="far"':''}>${Math.round(t.win*100)}%</td><td>${cd}</td><td class="status">${Math.abs(t.scale-1)>0.005?`damage ×${+t.scale.toFixed(2)}`:''}</td></tr>`; }).join('');
    $('#pubPrice').textContent=`1× (the line on each bar) is the usual damage of the skills in games now at that level. About half of the fights won is fair. Each shop card has a ${(r.chance*100).toFixed(1)}% chance to show this skill: it wins ${Math.round(r.win*100)}% against the game's original skills, and stronger ones are rarer. Every skill costs ${r.price} gold.`;
    $('#pubNotes').innerHTML=r.notes.map(n=>`<li>${esc(n)}</li>`).join('');
    // a new check (balance on or off) keeps the words someone has typed
    const typed=this.texts?this.read():null, old=this.texts, t=r.texts; if(typed){ for(const k of ['effect','effect_vi']) if(typed[k]!==old[k]) t[k]=typed[k]; for(const k of ['tiers_en','tiers_vi']) t[k]=t[k].map((v,i)=>typed[k][i]!==old[k][i]?typed[k][i]:v); }
    this.texts=r.texts; const row=(l,k,i)=>`<b>${l}</b>`+[['vi','Tiếng Việt'],['en','English']].map(([g,n])=>{ const key=k==='effect'?(g==='vi'?'effect_vi':'effect'):'tiers_'+g, v=i==null?t[key]:t[key][i]; return `<textarea rows="2" maxlength="400" data-tx="${key}" ${i==null?'':`data-i="${i}"`} aria-label="${l}, ${n}" placeholder="${n}">${esc(v)}</textarea>`; }).join('');
    $('#pubTexts').innerHTML=row('Effect','effect')+[0,1,2,3].map(i=>row('T'+(i+1),'tiers',i)).join(''); $('#pubBody').hidden=false; },
  read(){ const o={effect:'',effect_vi:'',tiers_en:['','','',''],tiers_vi:['','','','']}; document.querySelectorAll('#pubTexts [data-tx]').forEach(a=>{ const k=a.dataset.tx; if(a.dataset.i==null) o[k]=a.value.trim(); else o[k][+a.dataset.i]=a.value.trim(); }); return o; },
  async go(){ const id=this.id, k=SKILLS[id]; if(!k) return; this.err([]); $('#pubGo').disabled=true; $('#pubWait').textContent='Publishing…';
    try{ const icon=await this.icon(k).catch(e=>{ console.warn('icon',e); return null; }); await WS_SERVER.publish(id,{...this.ticks(),texts:this.read(),icon}); await this.load(); $('#pub').close();
      $('#skMsg').textContent='Published. Games where you turn Battle Mode on from now have it.'; }
    catch(e){ $('#pubWait').textContent='Not published:'; this.err(e.message.split('\n')); $('#pubGo').disabled=false; } },
  async off(id,name){ if(!await askYes(this.builtIn.has(id)?`New games go back to the built-in version of "${name}". Your saved skill stays here.`:`New games will no longer have "${name}". Your saved skill stays here.`,'Take it out','Keep it')) return false;
    await WS_SERVER.unpublish(id); await this.load(); return true; }
};
function renderPub(){ const b=$('#pubSkill'), s=$('#pubSt'); if(!b) return; const k=typeof W!=='undefined'?W:null, no=!k||k.type==='combo'; b.hidden=no; s.className='pubst'; s.textContent=''; if(no||!PUB.loaded) return;
  const p=PUB.on[k.id]; if(p){ const old=dirty||(k.at||0)>Date.parse(p.at); s.textContent=old?'Older version in the game':'In the game'; s.classList.add(old?'old':'on'); }
  else if(PUB.builtIn.has(k.id)) s.textContent='Built-in version in the game'; }
$('#pubSkill').addEventListener('click',()=>PUB.open());
$('#pubNo').addEventListener('click',()=>$('#pub').close());
$('#pub').addEventListener('close',()=>{ PUB.run++; PUB.halt(); });
$('#pubBal').addEventListener('change',()=>{ $('#pubCd').checked=$('#pubBal').checked; PUB.check(); });
$('#pubCd').addEventListener('change',()=>PUB.check());
$('#pubGo').addEventListener('click',()=>PUB.go());
$('#pubOff').addEventListener('click',async()=>{ const id=PUB.id; try{ if(await PUB.off(id,(SKILLS[id]||{}).name||id)){ $('#pub').close(); $('#skMsg').textContent=PUB.builtIn.has(id)?'New games have the built-in version again.':'Taken out of new games.'; } }catch(e){ PUB.err(['Not changed: '+e.message]); } });
// the whole workshop as one file, and back
$('#bakSave').addEventListener('click',async()=>{ try{ const b=await WS_SERVER.backup(), a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([JSON.stringify(b)],{type:'application/json'})); a.download='skill-workshop-'+b.at.slice(0,10)+'.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),5000); $('#skMsg').textContent=`Backup of ${Object.keys(b.docs).length} items downloaded.`; }catch(e){ $('#skMsg').textContent='No backup: '+e.message; } });
$('#bakLoad').addEventListener('click',()=>{ if(guard()) $('#bakFile').click(); });
$('#bakFile').addEventListener('change',async e=>{ const f=e.target.files[0]; e.target.value=''; if(!f) return;
  try{ const b=JSON.parse(await f.text()), docs=b&&b.docs; if(b.format!=='myquiz-skill-workshop'||!docs||typeof docs!=='object') throw new Error('this is not a workshop backup'); const n=Object.keys(docs).length;
    if(!await askYes(`Load ${n} items from "${f.name}"? Items with the same ID here are replaced; the rest stays.`,'Load','Cancel')) return;
    $('#skMsg').textContent='Loading the backup…'; await WS_SERVER.restore(docs); $('#skMsg').textContent=`Loaded ${n} items.`; }
  catch(err){ $('#skMsg').textContent='Not loaded: '+(err.message||err); } });
document.addEventListener('focusin',e=>{ if(e.target.matches&&e.target.matches('[data-selall]')) e.target.select(); });
PUB.load();
}
