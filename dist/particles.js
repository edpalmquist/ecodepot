'use strict';
const menu = document.querySelector('details');
document.addEventListener('pointerdown', e => {
  if (!menu.contains(e.target)) menu.open = false;
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && menu.open) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
document.addEventListener('focusin', e => {
  if (!menu.contains(e.target)) menu.open = false;
});
document.querySelectorAll('a[aria-disabled]').forEach(link => {
  link.addEventListener('click', e => e.preventDefault());
});

const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const motion = document.querySelector('.motion');
const seal = document.querySelector('.seal img');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const portrait = matchMedia('(max-aspect-ratio: 6/5)');
const names = ['ecodepot','chair','house','cycle','search'];
const {sin,cos,sqrt,abs,min,max,floor} = Math;
const TAU = 2*Math.PI;
const clamp = t => max(0,min(t,1));

function sequence(seed) {
  return () => { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
}
const rand = sequence(8124);

// Alternate spatial axes so adjacent particles stay together through a morph.
function order(points,axis=0){
  if(points.length<=96)return points;
  points.sort((a,b)=>a[axis]-b[axis]);
  const half=points.length>>1;
  return order(points.slice(0,half),1-axis).concat(order(points.slice(half),1-axis));
}

// Sample only the ink from the exported silhouettes, keeping the original aspect ratios.
async function silhouette(name,n){
  const img = new Image();
  img.src = 'assets/'+name+'.svg';
  await img.decode();
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 600;
  const c = stamp.getContext('2d',{willReadFrequently:true});
  const scale = 584/max(img.naturalWidth,img.naturalHeight);
  const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
  c.drawImage(img,300-w/2,300-h/2,w,h);
  const data = c.getImageData(0,0,600,600).data;
  const ink=[];
  for(let i=3;i<data.length;i+=4)if(data[i]>127)ink.push(i>>2);
  if(!ink.length)throw Error('Empty particle mask: '+name);
  const random = sequence(389857+names.indexOf(name));
  const size = [.90,.935,.96,.89,.87][names.indexOf(name)];
  const points=[];
  for(let i=0;i<n;i++){
    // Stratify across the silhouette to retain narrow chair legs and fine strokes.
    const p=ink[floor((i+random())*ink.length/n)];
    const x=(p%600+random()-300)/600, y=(floor(p/600)+random()-300)/600;
    const loose = random()>.895?random()**2:0;
    points.push([size*x+(random()-.5)*loose*.34,size*y+(random()-.5)*loose*.34,loose]);
  }
  return order(points);
}

let W,H,S,cx,cy,pixel,cloud,forms=[],particles,offset,spreadX,spreadY;
let time=0,raf=0,last=null,paused=reduced.matches,ready=false,tilt=0,yaw=0,lastUser=-10;
const mouse = {active:false,x:0,y:0,vx:0,vy:0,id:null};

function resize(){
  W=canvas.clientWidth;H=canvas.clientHeight;
  if(!W||!H)return;
  pixel=min(devicePixelRatio||1,2.5,sqrt(8500000/(W*H)));
  canvas.width=Math.round(W*pixel);canvas.height=Math.round(H*pixel);
  ctx.setTransform(pixel,0,0,pixel,0,0);
  ctx.fillStyle='#000';
  cx=W*.5;
  if(portrait.matches){
    const bottom=H*.777;
    const top=min(H*.34,document.querySelector('nav').getBoundingClientRect().bottom+6);
    cy=(bottom+top)/2;
    S=min(W*.91,(bottom-top)*1.02);
    // Keep the wide introductory cloud between the menu and the tagline.
    spreadX=min(1, W*.56/S);
    spreadY=.77;
  }else{
    S=min(W/1512,H/804)*600;
    cy=H*430/804;
    spreadX=spreadY=1;
  }
  end();
  if(ready)draw(0);
}

// Preserve the diffuse frame between forms and leave each silhouette still long enough to read.
const intro=2.45, morph=1.82, hold=5, cloudHold=1.35;
const period=morph*2+hold+cloudHold;
function draw(dt){
  ctx.clearRect(0,0,W,H);
  const elapsed=max(0,time-intro);
  const index=floor(elapsed/period)%names.length;
  const phase=elapsed%period, returning=phase>=morph+hold;
  const target=forms[index];
  const age=returning?phase-morph-hold:phase;
  const force=mouse.active && time-lastUser<1.35;
  const recovery=Math.exp(-dt*8.2), extra=clamp((1.36-(time-lastUser))*2.6);
  const ease=1-Math.exp(-dt*3);
  yaw+=((force?mouse.x*.104:0)-yaw)*ease;
  tilt+=((force?mouse.y*.056:0)-tilt)*ease;
  const turn=.037*sin(time*.56)+yaw, slope=.013*cos(time*.81)+tilt;
  const range2=(mouse.id !== null ? .203 : .17)**2;
  const dotScale=max(.61,(S/600)**.8);
  ctx.beginPath();
  for(let i=0;i<cloud.length;i++){
    const j=i*5,k=i*4;
    const seed=particles[j],a=particles[j+1],b=particles[j+2],c=particles[j+3],d=particles[j+4];
    const start=cloud[i],dest=target[i];
    const u=clamp((age-.44*b-.13*a)/1.24);
    const smooth=u*u*(3-2*u);
    const mix=returning?1-smooth:smooth;
    const burst=4*mix*(1-mix),twist=(a-.5)*.34*burst;
    const drift=(1-mix)*.014+mix*(.003+dest[2]*.055);
    const pulse=sin(a*TAU+time*(.61+.82*c));
    let x=start[0]*spreadX*(1-mix)+dest[0]*mix;
    let y=start[1]*spreadY*(1-mix)+dest[1]*mix;
    x+=burst*(c-.5)*.32+twist*2*y+turn*(b-.5)*.43+drift*pulse;
    y+=burst*((seed-.5)*.38-.048)-twist*2*x+slope*(b-.5)*.43+drift*cos(b*TAU+time*(.61+.52*seed));

    // Original spring, repulsion and pointer velocity model in canvas-local coordinates.
    let dx=offset[k],dy=offset[k+1],vx=offset[k+2],vy=offset[k+3];
    if(force||abs(dx)+abs(dy)+abs(vx)+abs(vy)>1e-5){
      let px=0,py=0;
      if(force){
        const rx=x-mouse.x,ry=y-mouse.y,q=rx*rx+ry*ry;
        if(q<range2*(.66+.75*c)){
          const lens=1-q/(range2*(.66+.75*c)),fade=lens*lens*extra,inv=1/sqrt(q+.000013);
          const repel=fade*(.032+.355*d*d)*inv;
          px=repel*(rx+ry*(b-.5)*1.45)+mouse.vx*fade*(.024+.095*a);
          py=repel*(ry-rx*(b-.5)*1.45)+mouse.vy*fade*(.024+.095*a);
        }
      }
      const spring=(px||py?212:93)*(1+.58*a);
      vx=(vx+(px-dx)*dt*spring)*recovery;vy=(vy+(py-dy)*dt*spring)*recovery;
      dx+=dt*vx;dy+=dt*vy;
      offset[k]=dx;offset[k+1]=dy;offset[k+2]=vx;offset[k+3]=vy;
    }
    const X=fitEdge(cx+S*x,S*dx,W,b),Y=fitEdge(cy+S*y,S*dy,H,a);
    const radius=dotScale*(start[2]+mix*(1.57+.52*d-start[2]))*(1+.045*pulse);
    ctx.moveTo(X+radius,Y);
    ctx.arc(X,Y,radius,0,TAU);
  }
  ctx.fill();
}
function fitEdge(p,delta,limit,seed){
  const room=max(0,(delta>0?limit-p:p)-3);
  if(delta)p+=delta*room*room/(room*room+(.56+1.32*seed)*delta*delta+1e-12);
  const inset=limit*(.042+.03*seed);
  const reach=max(.1,inset-3);
  if(p<inset)return inset-reach*Math.tanh((inset-p)/reach);
  if(p>limit-inset)return limit-inset+reach*Math.tanh((p-limit+inset)/reach);
  return p;
}
function loop(ms){
  raf=0;if(paused||document.hidden)return;
  const elapsed=last===null?0:min(.1,(ms-last)/1000);
  last=ms;time+=elapsed;
  const dt=min(.032,elapsed);
  mouse.vx*=Math.exp(-dt*10);mouse.vy*=Math.exp(-dt*10);
  draw(dt);wake();
}
function wake(){if(ready&&!paused&&!raf&&!document.hidden)raf=requestAnimationFrame(loop)}
function end(){mouse.active=false;mouse.id=null}
function track(e){
  if(paused||!e.isPrimary||!ready)return;
  const x=(e.clientX-cx)/S,y=(e.clientY-cy)/S;
  const duration=max(.012,time-lastUser);
  mouse.vx=mouse.active?max(-1.55,min(1.55,(x-mouse.x)/duration)):0;
  mouse.vy=mouse.active?max(-1.55,min(1.55,(y-mouse.y)/duration)):0;
  lastUser=time;mouse.active=true;mouse.x=x;mouse.y=y;
  if(e.pointerType!=='mouse')mouse.id=e.pointerId;
}
function setPaused(value){
  paused=value;last=null;end();
  motion.textContent=paused?'Play motion':'Pause motion';
  motion.classList.toggle('paused',paused);
  seal.src=paused?'assets/fieldwork.svg':'assets/fieldwork.gif';
  wake();
}
canvas.addEventListener('pointermove',track);
canvas.addEventListener('pointerdown',e=>{
  if(e.pointerType!=='mouse'&&e.isPrimary)canvas.setPointerCapture(e.pointerId);
  track(e);
});
canvas.addEventListener('pointerleave',end);
canvas.addEventListener('pointercancel',end);
canvas.addEventListener('pointerup',e=>{if(e.pointerType!=='mouse')end()});
window.addEventListener('blur',end);
window.addEventListener('resize',resize);
document.addEventListener('visibilitychange',()=>{last=null;wake()});
motion.addEventListener('click',()=>setPaused(!paused));
reduced.addEventListener('change',()=>setPaused(reduced.matches));
setPaused(paused);
resize();
async function init(){
  const response=await fetch('assets/cloud.json');
  const positions=await response.json();
  cloud=order(positions.map(([x,y,area])=>[
    (x/1920-.5)*1057/600, (y/1259-.5)*693/600+27.5/600, sqrt(area/Math.PI)*1057/1920
  ]));
  const n=cloud.length;
  particles=new Float32Array(5*n);offset=new Float32Array(4*n);
  for(let i=0;i<particles.length;i++)particles[i]=rand();
  forms=await Promise.all(names.map(name=>silhouette(name,n)));
  ready=true;resize();wake();
}
init().catch(error=>{
  console.error(error);
  canvas.style.background='center / min(46vw,55vh) auto no-repeat url("assets/ecodepot.svg")';
});
