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
const [red,green,blue]=getComputedStyle(canvas).getPropertyValue('--blue-rgb').trim().split(/\s+/).map(Number);
const desktopCount = 36000, compactCount = 15700;
const frame = new Float32Array(desktopCount * 3);
const gl = canvas.getContext('webgl', {alpha:true, depth:false, antialias:false, powerPreference:'low-power'});
let paint = gl ? gpuRenderer(gl) : bitmapRenderer(canvas.getContext('2d'));
const motion = document.querySelector('.motion');
const seal = document.querySelector('.seal img');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const portrait = matchMedia('(max-aspect-ratio: 6/5)');
const buildings = new Image();
const cell=180, side=720;
const stamp=document.createElement('canvas');
stamp.width=stamp.height=side;
const mask=stamp.getContext('2d',{willReadFrequently:true});
const ink=new Uint32Array(side*side), samples=new Uint32Array(desktopCount);
let columns,buildingCount,remaining=[];
const recent=[];
const {sin,cos,sqrt,abs,min,max,floor} = Math;
const TAU = 2*Math.PI;
const clamp = t => max(0,min(t,1));

function sequence(seed) {
  return () => { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
}
const rand = sequence(8124);

// Use every building once per pass. Keep the last dozen out of the next
// selection even when a new pass begins, so the seam isn't noticeable.
function nextBuilding(){
  if(!remaining.length)remaining=Array.from({length:buildingCount},(_,i)=>i);
  // Lead with a distinctive roofline or facade, even with motion disabled.
  const available=recent.length
    ? remaining.filter(id=>!recent.includes(id))
    : [2,3,11,12,13,17,27,36,39];
  const id=available[floor(Math.random()*available.length)];
  remaining.splice(remaining.indexOf(id),1);
  recent.push(id);
  if(recent.length>min(12,floor(buildingCount/2)))recent.shift();
  return id;
}

// Reuse one mask and two point buffers, independent of the number of buildings.
function silhouette(id,model){
  mask.clearRect(0,0,side,side);
  mask.drawImage(buildings,(id%columns)*cell,floor(id/columns)*cell,cell,cell,0,0,side,side);
  const data=mask.getImageData(0,0,side,side).data;
  let area=0;
  for(let i=3;i<data.length;i+=4)if(data[i]>127)ink[area++]=i>>2;
  if(!area)throw Error('Empty building mask: '+id);

  // Sample evenly down the facade, then pair dots from left to right in
  // equal-population strips so windows and rooflines move together.
  const random=sequence(389857+id);
  for(let i=0;i<desktopCount;i++){
    const p=ink[floor((i+random())*area/desktopCount)];
    samples[i]=((p%side)<<16)|floor(p/side);
  }
  const strip=300;
  for(let i=0;i<desktopCount;i+=strip)samples.subarray(i,i+strip).sort();
  for(let i=0;i<desktopCount;i++){
    const x=((samples[i]>>>16)+random())/side-.5;
    const y=((samples[i]&65535)+random())/side-.5;
    const loose=random()>.94?random()**2:0;
    model[i*3]=.96*x+(random()-.5)*loose*.34;
    model[i*3+1]=.96*y+(random()-.5)*loose*.34;
    model[i*3+2]=loose;
  }
}

let W,H,S,cx,cy,pixel,particles,burst,offset,count;
let source=new Float32Array(desktopCount*3),target=new Float32Array(desktopCount*3);
let time=0,raf=0,last=null,paused=reduced.matches,ready=false,tilt=0,yaw=0,lastUser=-10;
const mouse = {active:false,x:0,y:0,vx:0,vy:0,id:null};

function resize(){
  W=canvas.clientWidth;H=canvas.clientHeight;
  if(!W||!H)return;
  pixel=min(devicePixelRatio||1,2.5,sqrt(8500000/(W*H)));
  canvas.width=Math.round(W*pixel);canvas.height=Math.round(H*pixel);
  count=min(W,H)<580?compactCount:desktopCount;
  cx=W*.5;
  if(portrait.matches){
    const bottom=H*.777;
    const top=min(H*.34,document.querySelector('nav').getBoundingClientRect().bottom+6);
    cy=(bottom+top)/2;
    S=min(W*.91,(bottom-top)*1.02);
  }else{
    S=min(W/1512,H/804)*600;
    cy=H*430/804;
  }
  end();
  if(ready)draw(0);
}

const morph=1.82, hold=5;
const period=hold+morph;
let started=0;
function draw(dt){
  if(time-started>=period){
    started+=period;
    [source,target]=[target,source];
    silhouette(nextBuilding(),target);
  }
  const age=time-started-hold;
  const force=mouse.active && time-lastUser<1.35;
  const recovery=Math.exp(-dt*8.2), extra=clamp((1.36-(time-lastUser))*2.6);
  const ease=1-Math.exp(-dt*3);
  yaw+=((force?mouse.x*.104:0)-yaw)*ease;
  tilt+=((force?mouse.y*.056:0)-tilt)*ease;
  const turn=.037*sin(time*.56)+yaw, slope=.013*cos(time*.81)+tilt;
  const range2=(mouse.id !== null ? .203 : .17)**2;
  const dotScale=max(.32,(S/600)**.88)*sqrt(desktopCount/count);
  // Aim the fringe toward the taglines, which sit below the artwork on phones.
  const halfWidth=cx/S, above=cy/S, below=(H-cy)/S;
  const spreadX=portrait.matches ? .66 : .68/halfWidth;
  const spreadUp=portrait.matches ? .40 : .34/above;
  const spreadDown=portrait.matches ? .59 : .34/below;
  const stride=desktopCount/count;
  for(let i=0;i<count;i++){
    // Take samples throughout the sorted model on small screens.
    const slot=floor(i*stride),j=slot*5,k=slot*4,p=slot*3;
    const seed=particles[j],a=particles[j+1],b=particles[j+2],c=particles[j+3],d=particles[j+4];
    const u=clamp((age-.28*b-.12*a)/(morph-.4));
    const mix=u*u*(3-2*u);
    const drift=.003+(source[p+2]*(1-mix)+target[p+2]*mix)*.055;
    const pulse=sin(a*TAU+time*(.61+.82*c));
    const travelX=target[p]-source[p],travelY=target[p+1]-source[p+1];
    const curve=mix*(1-mix)*(seed-.5)*.8;
    let x=source[p]+travelX*mix-travelY*curve+turn*(b-.5)*.43+drift*pulse;
    let y=source[p+1]+travelY*mix+travelX*curve+slope*(b-.5)*.43+drift*cos(b*TAU+time*(.61+.52*seed));

    // Each dot briefly leaves its own path and rejoins it before the next hold.
    // Taper outward travel near the edges, especially on narrow phones.
    if(u>0 && u<1){
      const swell=4*mix*(1-mix);
      const bx=burst[slot*2],by=burst[slot*2+1];
      x+=swell*bx*spreadX*(bx>0?halfWidth-x:halfWidth+x);
      y+=swell*by*(by>0?spreadDown*(below-y):spreadUp*(above+y));
    }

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
    const out=i*3;
    frame[out]=X;
    frame[out+1]=Y;
    frame[out+2]=max(1.25,pixel*dotScale*(1.4+1.27*d)*(.91+.18*c+.045*pulse));
  }
  paint();
}

// A single point draw keeps the denser animation responsive on HiDPI screens.
function gpuRenderer(gl){
  const program=gl.createProgram();
  function compile(type,source){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  compile(gl.VERTEX_SHADER,`
    attribute vec3 particle;
    uniform vec2 viewport;
    void main(){
      gl_Position=vec4((2.0*particle.xy/viewport-1.0)*vec2(1.,-1.),0.,1.);
      gl_PointSize=particle.z;
    }`);
  compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    uniform vec3 inkColor;
    void main(){
      float coverage=1.-smoothstep(.22,.5,length(gl_PointCoord-vec2(.5)));
      gl_FragColor=vec4(inkColor*coverage,coverage);
    }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.uniform3f(gl.getUniformLocation(program,'inkColor'),red/255,green/255,blue/255);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  const at=gl.getAttribLocation(program,'particle');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at,3,gl.FLOAT,false,0,0);
  const viewport=gl.getUniformLocation(program,'viewport');
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  return ()=>{
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(viewport,W,H);
    gl.bufferData(gl.ARRAY_BUFFER,frame.subarray(0,count*3),gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.POINTS,0,count);
  };
}

// Without WebGL, composite the dots into one transparent bitmap per frame.
function bitmapRenderer(ctx){
  let image;
  return ()=>{
    const w=canvas.width,h=canvas.height;
    if(!image||w!==image.width||h!==image.height)image=ctx.createImageData(w,h);
    const rgba=image.data;
    rgba.fill(0);
    for(let i=0;i<count*3;i+=3){
      const x=frame[i]*pixel-.5,y=frame[i+1]*pixel-.5,r=frame[i+2]*.5;
      const left=max(0,Math.ceil(x-r)),right=min(w-1,x+r);
      const top=max(0,Math.ceil(y-r)),bottom=min(h-1,y+r);
      for(let v=top;v<=bottom;v++)for(let u=left;u<=right;u++){
        const q=((u-x)**2+(v-y)**2)/(r*r);
        if(q>=1)continue;
        const a=clamp((1-sqrt(q))/.56),k=(v*w+u)*4+3;
        rgba[k-3]=red;rgba[k-2]=green;rgba[k-1]=blue;
        rgba[k]+=(255-rgba[k])*a*a*(3-2*a);
      }
    }
    ctx.putImageData(image,0,0);
  };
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
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();cancelAnimationFrame(raf);raf=0});
canvas.addEventListener('webglcontextrestored',()=>{paint=gpuRenderer(gl);last=null;resize();wake()});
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
  const n=desktopCount;
  particles=new Float32Array(5*n);offset=new Float32Array(4*n);
  for(let i=0;i<particles.length;i++)particles[i]=rand();
  // Most dots trace the silhouette closely. A sparse fringe travels farther.
  burst=new Float32Array(2*n);
  for(let i=0;i<n;i++){
    const angle=TAU*rand(), reach=rand()**5;
    burst[2*i]=cos(angle)*reach;
    burst[2*i+1]=sin(angle)*reach;
  }
  buildings.src='assets/architecture.svg';
  await buildings.decode();
  columns=buildings.naturalWidth/cell;
  buildingCount=columns*(buildings.naturalHeight/cell);
  silhouette(nextBuilding(),source);
  silhouette(nextBuilding(),target);
  ready=true;resize();wake();
}
init().catch(error=>{
  console.error(error);
  canvas.style.background='center / min(46vw,55vh) auto no-repeat url("assets/house.svg")';
});
