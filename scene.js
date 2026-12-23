'use strict';
const canvas=document.querySelector('#scene'), gl=canvas.getContext('webgl2',{alpha:true,antialias:false,premultipliedAlpha:true});
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
let cardVisible=false;
let start=performance.now(), scatter=0, targetScatter=0, yaw=0, targetYaw=0, scatterVelocity=0, roseVelocity=0, yawVelocity=0, pulse=0, flash=0, last=0, mobile=false, rose=0, targetRose=0, showStarted=false;
const toast=document.querySelector('#toast');let toastTimer;
function notify(message){toast.textContent=message;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),3000)}
// Light the crown at exactly ten seconds, keeping the approach a little faster than the finish.
const FALL_END=1.10, TREE_START=2.35, TREE_READY=10.0, DESCENT_START=TREE_READY+.60, DESCENT_END=DESCENT_START+3;
const LANDING_GLOW_DURATION=.60;
const FIREWORK_START=DESCENT_END+.65, FIREWORK_END=FIREWORK_START+3.8, WRITING_START=FIREWORK_END+.1, WRITING_DURATION=4.8, SHOW_END=WRITING_START+WRITING_DURATION+.3;
function smoothstep(value){const x=Math.max(0,Math.min(1,value));return x*x*(3-2*x);}
function glowEnvelope(elapsed,rise,hold,duration){if(elapsed<0||elapsed>=duration)return 0;return smoothstep(elapsed/rise)*(1-smoothstep((elapsed-hold)/(duration-hold)));}
function setRoseMode(value){targetRose=value;}
const stageAnchors=[[0,0],[FALL_END,2],[TREE_START,3.2],[TREE_READY,12.9],[DESCENT_START,18.9],[DESCENT_END,23.6]];
function stageTime(time){
  for(let i=1;i<stageAnchors.length;i++){const [end,stageEnd]=stageAnchors[i];if(time<=end){const [begin,stageBegin]=stageAnchors[i-1];return stageBegin+(stageEnd-stageBegin)*(time-begin)/(end-begin);}}
  return 23.6+(time-DESCENT_END);
}
let introTime=0,introMusicSync=false,lastAudioTime=0,lastAudioAdvance=0;
function openingTime(now){
  if(!showStarted)return 0;
  if(reduce)return SHOW_END+1;
  const elapsed=Math.max(introTime,(now-start)/1000);
  if(introMusicSync&&!music.paused&&!music.seeking&&introTime<SHOW_END){
    const mediaTime=music.currentTime;
    if(mediaTime>lastAudioTime+.001){lastAudioTime=mediaTime;lastAudioAdvance=now;}
    const difference=mediaTime-elapsed;
    if(now-lastAudioAdvance<350&&Math.abs(difference)<.5){
      // Follow the music gradually; a stalled or coarse media clock cannot freeze the scene.
      introTime=Math.max(introTime,elapsed+Math.max(-.012,Math.min(.012,difference*.15)));
      start=now-introTime*1000;return introTime;
    }
  }
  introMusicSync=false;introTime=elapsed;return introTime;
}
const inkCanvas=document.querySelector('#inkCanvas'),inkContext=inkCanvas.getContext('2d');
const INK_SCALE=2;
const pen=document.querySelector('#pen'),trail=document.querySelector('#inkTrail');
const flourish=document.querySelector('#flourish'),flourishLength=flourish.getTotalLength();
flourish.style.strokeDasharray=String(flourishLength);flourish.style.strokeDashoffset=String(flourishLength);
const trailDots=Array.from({length:12},(_,i)=>{const dot=document.createElementNS('http://www.w3.org/2000/svg','circle');dot.setAttribute('r',String(.42+(i%3)*.28));dot.setAttribute('fill',i%3===0?'#fff4ca':'#ffcc83');trail.append(dot);return dot;});
// The artist's explicit centerlines determine every stroke and lifted connection.
// Final ink retains the original calligraphic outline and its thick/thin contrast.
const strokes=[...document.querySelectorAll('#writingGuides path')].map(path=>{
  const length=path.getTotalLength(),count=Math.max(1,Math.ceil(length/.75));
  const track=Array.from({length:count+1},(_,i)=>path.getPointAtLength(length*i/count));
  return {path,letter:Number(path.dataset.guide),length,track,finish:path.hasAttribute('data-finish')};
});
let inkTotal=0;
for(const stroke of strokes){stroke.start=inkTotal;stroke.end=stroke.start+stroke.length;inkTotal=stroke.end+6;}
const glyphInkTotal=inkTotal;inkTotal+=flourishLength;
function makeLetter(outline,i){
  const box=outline.getBBox();const left=Math.floor(box.x)-2,top=Math.floor(box.y)-2,width=Math.ceil(box.width+5)*INK_SCALE,height=Math.ceil(box.height+5)*INK_SCALE;
  const source=document.createElement('canvas');source.width=width;source.height=height;const ctx=source.getContext('2d',{willReadFrequently:true});
  ctx.setTransform(INK_SCALE,0,0,INK_SCALE,-left*INK_SCALE,-top*INK_SCALE);ctx.fillStyle='#fffdf5';ctx.fill(new Path2D(outline.getAttribute('d')));
  const original=ctx.getImageData(0,0,width,height),pixels=original.data;
  const own=strokes.filter(stroke=>stroke.letter===i),schedule=[];
  // Nearest centerline location, with ties favoring the earlier pen stroke. No corrective detours.
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=(y*width+x)*4;if(!pixels[offset+3])continue;
    const px=left+(x+.5)/INK_SCALE,py=top+(y+.5)/INK_SCALE;
    let best=Infinity,at=0;
    for(const stroke of own){for(let j=0;j<stroke.track.length;j++){
      const pt=stroke.track[j],d=(pt.x-px)**2+(pt.y-py)**2;
      if(d<best-.04){best=d;at=stroke.start+stroke.length*j/(stroke.track.length-1);}
    }}
    schedule.push({at,offset});
  }
  schedule.sort((a,b)=>a.at-b.at);
  const revealed=document.createElement('canvas');revealed.width=width;revealed.height=height;const output=revealed.getContext('2d');
  return {schedule,source:original,partial:output.createImageData(width,height),revealed,output,left,top,next:0};
}
const inkLetters=[...document.querySelectorAll('#letterOutlines path')].map(makeLetter);
let writingDone=false,previousDistance=-1;
function pointAtWritingDistance(distance){
  if(distance<0)return null;
  for(const stroke of strokes){if(distance>=stroke.start&&distance<=stroke.end)return {point:stroke.path.getPointAtLength(distance-stroke.start),stroke};}
  if(distance>=glyphInkTotal&&distance<=inkTotal)return {point:flourish.getPointAtLength(distance-glyphInkTotal),stroke:flourish};
  return null;
}
function renderInk(distance){
  if(distance<previousDistance){for(const letter of inkLetters){letter.partial.data.fill(0);letter.next=0;letter.output.clearRect(0,0,letter.revealed.width,letter.revealed.height);}}
  previousDistance=distance;inkContext.clearRect(0,0,inkCanvas.width,inkCanvas.height);
  for(const letter of inkLetters){let changed=false;
    while(letter.next<letter.schedule.length&&letter.schedule[letter.next].at<=distance){const {offset}=letter.schedule[letter.next++];letter.partial.data.set(letter.source.data.subarray(offset,offset+4),offset);changed=true;}
    if(changed)letter.output.putImageData(letter.partial,0,0);inkContext.drawImage(letter.revealed,letter.left*INK_SCALE,letter.top*INK_SCALE);
  }
}
function updateWriting(time){
  const progress=reduce?1:Math.max(0,Math.min(1,(time-WRITING_START)/WRITING_DURATION));
  document.querySelector('#card').classList.toggle('is-visible',reduce||time>=SHOW_END);
  if(writingDone&&progress===1)return;if(progress===0&&previousDistance===-1)return;writingDone=progress===1;const distance=progress*inkTotal;
  renderInk(progress>0?distance:-1);
  const flourishWritten=Math.min(flourishLength,Math.max(0,distance-glyphInkTotal));flourish.style.strokeDashoffset=String(flourishLength-flourishWritten);flourish.style.visibility=flourishWritten>0?'visible':'hidden';
  const tip=pointAtWritingDistance(distance);
  if(tip&&progress>0&&progress<1){
    pen.setAttribute('transform',`translate(${tip.point.x} ${tip.point.y})`);pen.setAttribute('opacity','1');trail.setAttribute('opacity','1');
    trailDots.forEach((dot,i)=>{const sample=pointAtWritingDistance(distance-(i+1)*1.85);if(!sample||sample.stroke!==tip.stroke){dot.setAttribute('opacity','0');return;}dot.setAttribute('cx',String(sample.point.x));dot.setAttribute('cy',String(sample.point.y));dot.setAttribute('opacity',String((1-i/12)*.65));});
  }else{pen.setAttribute('opacity','0');trail.setAttribute('opacity','0');}
}
const fireworksCanvas=document.querySelector('#fireworks'),fireworksContext=fireworksCanvas.getContext('2d');
const fireworkColors=['#ffffff','#fffdf7','#f6fbff','#ffffff','#f4faff','#e9f4ff','#fffdfa','#c1e1ff','#ffe0a2','#f8e7c4'];
// Five different shells, staggered in height, scale and brightness so the distant ones remain delicate.
const fireworks=[
  {delay:0,side:-1,height:.31,flight:.76,radius:.275,distance:.29,count:620,depth:1},
  {delay:.16,side:1,height:.14,flight:.69,radius:.12,distance:.36,count:260,depth:.62},
  {delay:.48,side:-1,height:.12,flight:.72,radius:.105,distance:.36,count:225,depth:.68},
  {delay:.88,side:1,height:.32,flight:.77,radius:.30,distance:.29,count:620,depth:1},
  {delay:1.34,side:-1,height:.49,flight:.63,radius:.15,distance:.38,count:330,depth:.80}
].map((shell,index)=>{
  const particles=Array.from({length:shell.count},(_,i)=>{
    const a=i/shell.count*Math.PI*2+(Math.random()-.5)*.05;
    const speed=(.76+Math.random()*.38)*(i%5===0?.45+Math.random()*.27:i%3===0?.81:1);
    return {x:Math.cos(a)*speed,y:Math.sin(a)*speed,life:1.38+Math.random()*.62,phase:Math.random()*Math.PI*2,size:(.52+Math.pow(Math.random(),1.6)*1.52)*(.58+.42*shell.depth),color:fireworkColors[(i+index)%fireworkColors.length]};
  });return {...shell,start:FIREWORK_START+shell.delay,particles};
});
const meteors=[{first:4.6,period:23.8,side:1},{first:9.2,period:29.6,side:-1}];
function activeMeteors(time){return meteors.map(meteor=>{const elapsed=time-meteor.first,phase=elapsed>=0?elapsed%meteor.period:-1;return {...meteor,phase,cycle:Math.max(0,Math.floor(elapsed/meteor.period))};}).filter(meteor=>meteor.phase>=0&&meteor.phase<1.2);}
function drawMeteor(ctx,meteor,width,height){
  const progress=meteor.phase/1.2,span=Math.min(width,height),drift=.045*Math.sin(meteor.cycle*2.4),direction=-meteor.side;
  const startX=width*(meteor.side>0?.88+drift:.12+drift),startY=height*(.055+.04*Math.sin(meteor.cycle+meteor.side));
  const dx=direction*span*.26,dy=span*.13;
  const x=startX+dx*progress,y=startY+dy*progress;
  const tail=.28,tailX=startX+dx*Math.max(0,progress-tail),tailY=startY+dy*Math.max(0,progress-tail);
  const fade=Math.sin(Math.PI*Math.min(1,progress*1.08));if(fade<=0||Math.hypot(x-tailX,y-tailY)<.1)return;
  const gradient=ctx.createLinearGradient(tailX,tailY,x,y);gradient.addColorStop(0,'#b9dcff00');gradient.addColorStop(.5,'#aed7ff35');gradient.addColorStop(.88,'#e6f7ffad');gradient.addColorStop(1,'#fffdf4');
  ctx.globalAlpha=fade*.85;ctx.strokeStyle=gradient;ctx.lineWidth=1.25;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(tailX,tailY);ctx.lineTo(x,y);ctx.stroke();
  const glow=ctx.createRadialGradient(x,y,0,x,y,7);glow.addColorStop(0,'#ffffff');glow.addColorStop(.22,'#c8eaff88');glow.addColorStop(1,'#a3d9ff00');ctx.fillStyle=glow;ctx.fillRect(x-7,y-7,14,14);
}
// Use the foreground particle canvas for occlusion instead of a guessed cone.
// A small, smoothly sampled coverage mask softens only the real branches and gaps.
const treeCoverage=document.createElement('canvas'),treeCoverageContext=treeCoverage.getContext('2d');
let coverageTime=-Infinity;
function occludeTree(ctx,width,height,time){
  if(!treeCoverageContext||!gl)return;
  const maskWidth=Math.max(1,Math.ceil(width/2.5)),maskHeight=Math.max(1,Math.ceil(height/2.5));
  if(treeCoverage.width!==maskWidth||treeCoverage.height!==maskHeight){treeCoverage.width=maskWidth;treeCoverage.height=maskHeight;coverageTime=-Infinity;}
  if(time<coverageTime||time-coverageTime>=1/32){
    treeCoverageContext.clearRect(0,0,maskWidth,maskHeight);
    treeCoverageContext.imageSmoothingEnabled=true;
    treeCoverageContext.drawImage(canvas,0,0,maskWidth,maskHeight);
    coverageTime=time;
  }
  ctx.save();ctx.globalAlpha=1;ctx.globalCompositeOperation='destination-out';ctx.imageSmoothingEnabled=true;
  // Accumulate the real translucent particle coverage; dense boughs block the
  // fireworks, while light wisps along the edge stay naturally semi-transparent.
  for(let pass=0;pass<4;pass++)ctx.drawImage(treeCoverage,0,0,width,height);
  ctx.restore();
}
let fireworksWidth=0,fireworksHeight=0,fireworksVisible=false;
function renderFireworks(time){
  if(!fireworksContext)return;
  const width=fireworksCanvas.clientWidth,height=fireworksCanvas.clientHeight;
  if(width!==fireworksWidth||height!==fireworksHeight){fireworksWidth=width;fireworksHeight=height;const resolution=Math.min(devicePixelRatio||1,2);fireworksCanvas.width=width*resolution;fireworksCanvas.height=height*resolution;fireworksContext.setTransform(resolution,0,0,resolution,0,0);}
  const ctx=fireworksContext,showFireworks=!reduce&&time>=FIREWORK_START&&time<=FIREWORK_END;
  const shootingStars=!reduce&&!showFireworks?activeMeteors(time):[];
  const active=showFireworks||shootingStars.length>0;if(!active&&!fireworksVisible)return;ctx.clearRect(0,0,width,height);fireworksVisible=active;if(!active)return;
  const span=Math.min(width,height*1.36),radiusBase=Math.min(width,height);
  ctx.globalCompositeOperation='lighter';
  for(const meteor of shootingStars)drawMeteor(ctx,meteor,width,height);
  if(showFireworks)for(const shell of fireworks){
    const elapsed=time-shell.start;if(elapsed<0||elapsed>shell.flight+2.0)continue;
    const origin={x:width*.5+shell.side*span*.15,y:height*.61};
    const radius=Math.min(radiusBase*shell.radius,width*.245),margin=radius*1.05+3;
    const center={x:Math.max(margin,Math.min(width-margin,width*.5+shell.side*span*shell.distance)),y:Math.max(radius*.94+5,height*shell.height)};
    const flightPosition=t=>{const q=Math.max(0,Math.min(1,t/shell.flight));return{x:origin.x+(center.x-origin.x)*q*q,y:origin.y+(center.y-origin.y)*(1-Math.pow(1-q,1.68))};};
    if(elapsed<shell.flight){
      for(let i=36;i>=0;i--){const p=flightPosition(elapsed-i*.012);if(elapsed-i*.012<0)continue;const fade=1-i/37;ctx.globalAlpha=fade*.68*shell.depth;ctx.fillStyle=i%4?'#f2f8ff':'#ffdfa6';ctx.beginPath();ctx.arc(p.x+Math.sin(i*2.17)*i*.08,p.y,Math.max(.34,2.1*fade*shell.depth),0,Math.PI*2);ctx.fill();}
      const p=flightPosition(elapsed),r=15*shell.depth,glow=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r);glow.addColorStop(0,'#ffffff');glow.addColorStop(.18,'#ecf7ff9b');glow.addColorStop(1,'#d8ebff00');ctx.globalAlpha=.9*shell.depth;ctx.fillStyle=glow;ctx.fillRect(p.x-r,p.y-r,r*2,r*2);continue;
    }
    const burst=elapsed-shell.flight;
    if(burst<.58){const fade=Math.pow(1-burst/.58,1.6),r=25+radius*(.38+burst*.7);const glow=ctx.createRadialGradient(center.x,center.y,0,center.x,center.y,r);glow.addColorStop(0,'#ffffff');glow.addColorStop(.12,'#f8faff');glow.addColorStop(.48,'#dcecff45');glow.addColorStop(1,'#b7d6ff00');ctx.globalAlpha=fade*.94*shell.depth;ctx.fillStyle=glow;ctx.fillRect(center.x-r,center.y-r,r*2,r*2);}
    for(const particle of shell.particles){if(burst>particle.life)continue;
      const position=t=>{const travel=radius*(1-Math.exp(-t*2.4));return{x:center.x+particle.x*travel,y:center.y+particle.y*travel+radius*t*t*.13};};
      const fade=Math.pow(1-burst/particle.life,.65)*Math.min(1,burst/.075+.4)*shell.depth,spark=.76+.24*Math.pow(Math.sin(time*12+particle.phase),2);
      ctx.strokeStyle=particle.color;ctx.lineWidth=Math.max(.48,particle.size*.84);ctx.lineCap='round';
      for(let tail=particle.size>.85?3:2;tail>=0;tail--){const a=position(Math.max(0,burst-(tail+1)*.041)),b=position(Math.max(0,burst-tail*.041));ctx.globalAlpha=fade*spark*(1-tail/4)*.95;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}
      const p=position(burst);ctx.globalAlpha=fade*spark;ctx.fillStyle=particle.color;ctx.beginPath();ctx.arc(p.x,p.y,particle.size,0,Math.PI*2);ctx.fill();if(particle.size>1.48){ctx.globalAlpha=fade*.20;ctx.beginPath();ctx.arc(p.x,p.y,particle.size*2.1,0,Math.PI*2);ctx.fill();}
    }
  }
  if(showFireworks)occludeTree(ctx,width,height,time);
  ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
}
if(gl){
const pathTau=Math.PI*2;
function fallPoint(s){return [-.36*Math.sin(Math.PI*s),3.9-6.12*(1-Math.pow(1-s,1.5)),.11*Math.pow(Math.sin(Math.PI*s),2)];}
function runwayPoint(s){const angle=-pathTau*(1-s),radius=2.76*s;return [Math.cos(angle)*radius,-2.22+.14*s*s,Math.sin(angle)*radius];}
function spiralPoint(h){const angle=h*pathTau*6.25,radius=2.72*Math.pow(Math.max(0,1-h),.99)+.04+.035*Math.sin(h*pathTau*8);return [Math.cos(angle)*radius,-2.08+h*5.1+.065*Math.sin(angle*2),Math.sin(angle)*radius];}
function projectPathPoint(point,yaw){const [x,y,z]=point,cs=Math.cos(yaw),sn=Math.sin(yaw),rx=cs*x+sn*z,rz=-sn*x+cs*z,viewY=y*Math.cos(.24)-rz*Math.sin(.24),viewZ=y*Math.sin(.24)+rz*Math.cos(.24),perspective=12/Math.max(3,12-viewZ);return [rx*perspective,viewY*perspective];}
function pathDistance(a,b){
  const world=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);let projected=0;
  for(const heading of [0,.4,.8]){const u=projectPathPoint(a,heading),v=projectPathPoint(b,heading);projected+=Math.hypot(v[0]-u[0],v[1]-u[1])/3;}
  return world*.55+projected*.45;
}
function arcTable(pointAt,size){
  const samples=2048,distances=new Float64Array(samples+1);let previous=pointAt(0);
  for(let i=1;i<=samples;i++){const point=pointAt(i/samples);distances[i]=distances[i-1]+pathDistance(previous,point);previous=point;}
  const result=new Float32Array(size);let at=1;
  for(let i=0;i<size;i++){const target=distances[samples]*i/(size-1);while(at<samples&&distances[at]<target)at++;const start=distances[at-1],interval=distances[at]-start;result[i]=(at-1+(interval>0?(target-start)/interval:0))/samples;}
  return result;
}
const fallArc=arcTable(fallPoint,32),runwayArc=arcTable(runwayPoint,48),spiralArc=arcTable(spiralPoint,128);
const vertex=`#version 300 es
precision highp float;
in vec3 aPosition;in vec4 aData;in vec3 aColor;
uniform float uTime,uStage,uSnowTime,uYaw,uScatter,uPulse,uFlash,uDpr,uAspect,uMobile,uHeight,uRose,uTreeGlow,uGlowRose,uCrownCue;
uniform float uFallArc[32],uRunwayArc[48],uSpiralArc[128];
out vec3 vColor;out float vAlpha;out float vType;out float vSpark;out float vAccent;out float vTreeGlow;
const float TAU=6.28318530718;
float ease(float x){x=clamp(x,0.,1.);return x*x*(3.-2.*x);}
float windowEase(float t,float enter,float peak,float end,float gone){return ease((t-enter)/(peak-enter))*(1.-ease((t-end)/(gone-end)));}
float softStart(float f){float x=clamp(f,0.,1.),r=.065;return x<r?x*x/(2.*r*(1.-r*.5)):(x-r*.5)/(1.-r*.5);}
float softEnd(float f){return 1.-softStart(1.-clamp(f,0.,1.));}
float approachPace(float f){float x=clamp(f,0.,1.);return softEnd(x+.15*x*(1.-x));}
float fallDistance(float f){float x=clamp(f,0.,1.)*31.;int i=min(int(x),30);return mix(uFallArc[i],uFallArc[i+1],x-float(i));}
float runwayDistance(float f){float x=clamp(f,0.,1.)*47.;int i=min(int(x),46);return mix(uRunwayArc[i],uRunwayArc[i+1],x-float(i));}
float spiralDistance(float f){float x=clamp(f,0.,1.)*127.;int i=min(int(x),126);return mix(uSpiralArc[i],uSpiralArc[i+1],x-float(i));}
float spiralFlight(float t){if(t<3.2)return 0.;if(t<12.9)return spiralDistance(approachPace((t-3.2)/9.7));if(t<18.9)return 1.;if(t<23.6)return 1.-ease((t-18.9)/4.7);return 0.;}
vec3 spiralAt(float h){float angle=h*TAU*6.25;float radius=2.72*pow(max(0.,1.-h),.99)+.04+.035*sin(h*TAU*8.);return vec3(cos(angle)*radius,-2.08+h*5.1+.065*sin(angle*2.),sin(angle)*radius);}
vec3 travellingLight(float t){
  // All three sections are sampled by travel distance, with a curved transition at the base.
  if(t<2.0){float s=fallDistance(softStart((t-.15)/1.85));float curve=sin(s*3.14159265);return vec3(-.36*curve,mix(3.9,-2.22,1.-pow(1.-s,1.5)),.11*curve*curve);}
  if(t<3.2){float s=runwayDistance((t-2.)/1.2);float angle=-TAU*(1.-s);float radius=2.76*s;return vec3(cos(angle)*radius,mix(-2.22,-2.08,s*s),sin(angle)*radius);}
  return spiralAt(spiralFlight(t));
}
void main(){
  vec3 p=aPosition;float kind=aData.x,seed=aData.y,sz=aData.z,bright=aData.w,t=uStage,clockTime=uTime;
  float reveal=1.,move=.057*clockTime+uYaw,accent=0.,accentSize=0.;
  float twinkle=.67+.33*sin(clockTime*(1.2+seed*3.2)+seed*82.);
  float spark=pow(max(0.,sin(clockTime*(.8+seed*2.1)+seed*161.)),22.);
  float rose=uRose;
  float unfolding=uRose;
  float gold=ease((t-18.9)/5.2)*(1.-rose);
  float ascent=windowEase(t,2.45,3.2,12.75,13.3),descent=windowEase(t,18.6,19.0,23.6,24.2);
  float flight=spiralFlight(t),travelling=max(ascent,descent),formedHeight=t<3.2?0.:t<12.9?flight:1.;
  if(kind<.5){
    reveal=ease((t-1.25)/3.0);move*=.25;p.y+=sin(clockTime*.85+seed*12.)*.018;
    bright*=1.+rose*.18+gold*.17;p.xz*=1.+unfolding*.105;
  }else if(kind<1.5){
    float h=clamp((p.y+2.33)/4.9,0.,1.);
    float formed=ease((formedHeight-h*.79-seed*.055)/.155);reveal=formed;
    vec3 origin=vec3(p.x*1.8,-2.46,p.z*1.8);p=mix(origin,p,formed);p.y+=.022*sin(clockTime*1.3+seed*51.);
  }else if(kind<2.5||kind>14.5){
    reveal=ease((formedHeight-seed+.055)/.055)*ease((t-3.05)/.35);twinkle=.92+.08*sin(clockTime*2.6+seed*20.);
    float passing=exp(-pow((seed-flight)/.042,2.))*travelling;
    bright*=1.+passing*1.2+rose*.25;if(kind>14.5){bright*=.26+1.12*rose+.35*gold;}
  }else if(kind<3.5){
    reveal=ease((t-12.18)/.72);move=0.;twinkle=.87+.13*sin(clockTime*1.9+seed*20.);bright*=1.+uCrownCue*.72;p*=vec3(1.+uPulse*.045,1.,1.+uPulse*.045);
  }else if(kind<4.5){
    reveal=ease(t/3.0);move*=.07;p.y=mod(p.y+7.-clockTime*(.019+seed*.05),14.)-7.;
  }else if(kind<5.5){
    reveal=ease((t-9.5-(p.y+2.3)*.28)/2.3);move*=.95;
  }else if(kind<6.5){
    reveal=ease((t-6.2)/4.9);move*=.95;p.x+=sin(clockTime*2.15+p.y*89.+seed*9.)*.048;p.z+=sin(clockTime*.92+seed*22.)*.09;twinkle*=.65;p.xz*=1.+unfolding*.14;
  }else if(kind<7.5){
    // The same light retraces this exact three-dimensional spiral in reverse.
    if(t<13.1){p=travellingLight(t);reveal=ease((t-.15)/.7)*(1.-ease((t-12.9)/.2));}
    else if(t<18.9){p=spiralAt(1.);reveal=0.;}
    else if(t<24.2){p=travellingLight(t);reveal=ease((t-18.9)/.25)*(1.-ease((t-23.65)/.55));}
    else{p=spiralAt(0.);reveal=0.;}
    twinkle=.93+.07*sin(clockTime*2.);
  }else if(kind<11.5){
    reveal=ease((t-11.55-(p.y+2.3)*.125)/.77);twinkle=.94+.06*sin(clockTime*1.9+seed*15.);move*=.95;
  }else if(kind<12.5){
    // Fine, decaying particles are delayed samples of the very same moving light.
    float lag=seed*.76;float tailTime=t-lag;p=travellingLight(tailTime);
    float trailing=max(windowEase(tailTime,.4,.75,12.86,13.05),windowEase(tailTime,18.9,19.08,23.59,23.73));
    reveal=trailing*(1.-seed)*(.3+.7*spark);p.xz+=vec2(sin(seed*356.),cos(seed*371.))*seed*.065;p.y+=sin(seed*791.)*.035*seed;
  }else if(kind<13.5){p=vec3(0.,3.02,.04);reveal=ease((t-12.72)/.18);move=0.;twinkle=.94+.06*sin(clockTime*2.);bright*=1.+uCrownCue*.85;}
  else{
    // Free-falling snow lives throughout the 3D sky and follows the tree's smooth manual yaw.
    p.y=mod(p.y+9.-uSnowTime*(.25+seed*.38),18.)-9.;
    p.x+=sin(uSnowTime*(.38+seed*.45)+seed*91.)*.17;
    p.z+=cos(uSnowTime*.31+seed*53.)*.16;
    move=uYaw;twinkle=.84+.16*sin(uSnowTime*.7+seed*23.);reveal=1.;
  }
  
  bool bough=(kind>.5&&kind<2.5)||(kind>4.5&&kind<5.5)||(kind>7.5&&kind<11.5)||kind>14.5;
  if(bough){
    float h=clamp((p.y+2.33)/4.9,0.,1.),az=atan(p.z,p.x),r=length(p.xz);
    float sheet=sin(az*4.+h*7.5+clockTime*.14);
    float ring=1.+unfolding*(.185+.085*sheet)*(1.-.42*h);
    p.xz*=ring;
    p.y+=unfolding*(.085+.15*(1.-h))*sheet*min(1.,r/.8);
    if(kind<1.5||kind>4.5&&kind<5.5){float hash=fract(sin(dot(aPosition,vec3(12.9898,78.233,38.164)))*43758.5453);float angle=hash*TAU;float dust=unfolding*pow(hash,5.)*.72;p.xz+=vec2(cos(angle),sin(angle))*dust;p.y+=sin(hash*43.)*dust*.55;}
  }
  if((kind>.5&&kind<3.5)||(kind>4.5&&kind<5.5)||(kind>7.5&&kind<11.5)||kind>14.5){
    float hash=fract(sin(dot(aPosition,vec3(12.9898,78.233,38.164)))*43758.5453),angle=hash*TAU;
    float spread=ease(clamp(uScatter,0.,1.)),curl=sin(spread*3.14159265);spread=mix(spread,ease(spread),hash*.28);vec2 radial=normalize(p.xz+vec2(cos(angle),sin(angle))*.22);vec2 tangent=vec2(-radial.y,radial.x);float burst=(.90+hash*3.45)*spread;
    p.xz+=radial*burst+tangent*(.35+.55*hash)*curl;p.y+=sin(hash*52.)*spread*2.45+curl*.38*sin(hash*19.);bright*=1.+uFlash*(.28+.9*pow(hash,4.));
    // A small fraction of the original needles and glints grow into readable, shimmering stars.
    if(kind>.5&&kind<1.5&&hash>.997){
      float major=step(.99955,hash);accent=spread*mix(.45,1.,major);accentSize=spread*mix(3.5,12.0,major);
    }else if(kind>4.5&&kind<5.5){
      float major=step(.92,hash);accent=spread*mix(.42,1.,major);accentSize=spread*mix(1.8,9.0,major);
    }
    bright*=1.+accent*(.38+1.15*spark);

  }
  bool treePart=bough||(kind>2.5&&kind<3.5)||(kind>12.5&&kind<13.5);
  float treeGlow=treePart?uTreeGlow*(1.-.72*ease(uScatter)):0.;
  bright*=1.+treeGlow*mix(.95+.35*seed,.65+.25*seed,uGlowRose);
  float cs=cos(move),sn=sin(move);p.xz=mat2(cs,-sn,sn,cs)*p.xz;
  float pitch=.24,viewY=p.y*cos(pitch)-p.z*sin(pitch),viewZ=p.y*sin(pitch)+p.z*cos(pitch),depth=12.-viewZ,projection=12./max(3.,depth);
  float widescreen=smoothstep(1.35,1.8,uAspect);float scale=mix(min(mix(.201,.227,widescreen),uAspect*.26),min(.168,uAspect*.325),uMobile);vec2 q=vec2(p.x*projection*scale/uAspect,viewY*projection*scale);q.y+=mix(.050+.03*widescreen,.16,uMobile);gl_Position=vec4(q,0.,1.);
  float deviceScale=mix(max(.86,uHeight/820.),clamp(uHeight*scale/(820.*.201),.45,.86),uMobile);float glint=kind>2.5&&kind<3.5?1.1:1.;
  gl_PointSize=clamp((sz+accentSize*(.84+.26*spark))*uDpr*projection*deviceScale*(1.+spark*.3)*glint,1.0,140.);
  if(kind>13.5&&kind<14.5)gl_PointSize=clamp(sz*uDpr*projection*deviceScale,1.,2.8*uDpr);
  if(kind>7.5&&kind<11.5)gl_PointSize=clamp(sz*uDpr*projection*deviceScale*(1.+uFlash*.14),2.,45.);
  gl_PointSize*=1.+treeGlow*.31;
  vColor=aColor;
  if(kind<3.5||kind>4.5&&kind<6.5||kind>11.5&&kind<12.5||kind>14.5){
    float mixHue=kind>2.5&&kind<3.5?.18:1.;vec3 pink=mix(vColor,vec3(1.,.70,.77),.82);vec3 warm=mix(vColor,vec3(1.,.83,.53),.58);
    vColor=mix(vColor,pink,rose*mixHue);vColor=mix(vColor,warm,gold*mixHue);
  }
  if(kind>6.5&&kind<7.5)vColor=mix(aColor,vec3(1.,.77,.43),descent);
  // Respect the active color family during the one-shot bloom, including ornaments and crown.
  vec3 glowTint=mix(vec3(1.,.91,.72),vec3(1.,.30,.53),uGlowRose);
  vColor=mix(vColor,glowTint,treeGlow*mix(.57,.86,uGlowRose));

  float luminosity=(kind>.5&&kind<2.5||kind>14.5)?(1.26+.14*rose):1.;vAlpha=reveal*bright*twinkle*luminosity*mix(1.,treePart?.92:1.,uMobile);vType=kind;vSpark=spark;vAccent=accent;vTreeGlow=treeGlow;
}`;
const fragment=`#version 300 es
precision highp float;
in vec3 vColor;in float vAlpha;in float vType;in float vSpark;in float vAccent;in float vTreeGlow;out vec4 color;
float segment(vec2 p,vec2 a,vec2 b){vec2 v=b-a;float u=clamp(dot(p-a,v)/dot(v,v),0.,1.);return length(p-a-v*u);}
float lineGlow(float d,float w){return 1.-smoothstep(w,w+.021,d);}
void main(){
  vec2 p=gl_PointCoord-.5;float r=length(p); if(r>.5)discard;
  float core=exp(-r*r*37.);float halo=exp(-r*r*12.)*(.22+vTreeGlow*.16);float star=0.;
  if((vType>2.5&&vType<3.5)||(vType>4.5&&vType<5.5)||(vType>6.5&&vType<7.5)){
    star=exp(-abs(p.x)*51.)*exp(-abs(p.y)*8.)+exp(-abs(p.y)*51.)*exp(-abs(p.x)*8.);star*=.22+vSpark*.78;
  }
  if(vType>6.5&&vType<7.5||vType>12.5&&vType<13.5){star+=exp(-abs(p.y)*85.)*exp(-abs(p.x)*2.8)*1.25+exp(-abs(p.x)*79.)*exp(-abs(p.y)*4.)*.9;star+=exp(-abs(p.x-p.y)*53.)*exp(-r*12.)*.45+exp(-abs(p.x+p.y)*53.)*exp(-r*12.)*.45;}
  if(vAccent>0.){
    float rays=exp(-abs(p.x)*44.)*exp(-abs(p.y)*7.)+exp(-abs(p.y)*44.)*exp(-abs(p.x)*7.);
    float diagonal=exp(-abs(p.x-p.y)*63.)*exp(-r*18.)+exp(-abs(p.x+p.y)*63.)*exp(-r*18.);
    star+=vAccent*(rays*(.32+.95*vSpark)+diagonal*.33*vSpark);
    halo+=vAccent*.16;
  }
  if(vType>13.5&&vType<14.5){core=exp(-r*r*19.);halo=exp(-r*r*9.)*.08;}
  if(vType>5.5&&vType<6.5){core=exp(-p.x*p.x*12.-p.y*p.y*140.);halo=exp(-p.x*p.x*7.-p.y*p.y*48.)*.18;}
  if(vType>7.5&&vType<11.5){
    float shape=0.;float shine=0.;
    if(vType<8.5){ // faceted golden bell, including crown and clapper
      float y=p.y;float x=abs(p.x);float halfWidth=.075+.18*smoothstep(-.27,.19,y)+.052*smoothstep(.10,.19,y);
      float body=(1.-smoothstep(halfWidth-.02,halfWidth+.015,x))*smoothstep(-.28,-.22,y)*(1.-smoothstep(.175,.205,y));
      float rim=(1.-smoothstep(.27,.29,x))*(1.-smoothstep(.025,.042,abs(y-.18)));
      float handle=lineGlow(abs(length(p-vec2(0.,-.265))-.058),.013);float clapper=1.-smoothstep(.035,.059,length(p-vec2(0.,.26)));
      float side=exp(-abs(p.x+.075)*32.)*body;shape=body*.6+rim*.94+handle*.9+clapper*.94;shine=side*.78+exp(-length(p-vec2(-.045,-.09))*12.)*body*.6;
    }else if(vType<9.5){ // translucent diamond icicle
      float d=abs(p.x)*1.7+abs(p.y)*.95;shape=(1.-smoothstep(.30,.33,d))*.38+lineGlow(abs(d-.3),.017);shine=(1.-smoothstep(.02,.048,abs(p.x)))*(1.-smoothstep(.22,.30,abs(p.y)))*.65;
    }else if(vType<10.5){ // six crystalline arms with fine offshoots
      float d=1.;for(int j=0;j<6;j++){float a=float(j)*1.04719755;vec2 v=vec2(cos(a),sin(a)),t=vec2(-v.y,v.x);d=min(d,segment(p,vec2(0.),v*.35));d=min(d,segment(p,v*.19,v*.28+t*.09));d=min(d,segment(p,v*.19,v*.28-t*.09));d=min(d,segment(p,v*.09,v*.17+t*.06));d=min(d,segment(p,v*.09,v*.17-t*.06));}shape=lineGlow(d,.011);shine=exp(-r*r*70.)*.5;
    }else{ // small gold star
      float a=atan(p.y,p.x)+1.5707963;float n=mod(a+6.2831853,1.256637);float bound=mix(.14,.31,abs(n-.6283185)/.6283185);shape=(1.-smoothstep(bound-.02,bound,r))*.72+lineGlow(abs(r-bound),.011);shine=exp(-r*r*45.)*.5;
    }
    float glow=exp(-r*r*13.)*.12;float alpha=(shape+glow)*vAlpha;vec3 rgb=vColor*(shape+glow)+vec3(.94,.97,1.)*shine; color=vec4(rgb*vAlpha,alpha);return;
  }
  if(vType>11.5&&vType<12.5){core=exp(-r*r*46.);halo=exp(-r*r*13.)*.35;}float intensity=(core+halo+star)*(1.-smoothstep(.35,.5,r))*vAlpha;color=vec4(vColor*intensity,intensity);
}`;
function compile(type,source){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s}
const program=gl.createProgram();gl.attachShader(program,compile(gl.VERTEX_SHADER,vertex));gl.attachShader(program,compile(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));gl.useProgram(program);
const TAU=Math.PI*2, rand=()=>Math.random(), colors=[[.16,.37,.85],[.37,.64,.99],[.67,.82,1],[.91,.94,1],[1,.85,.57]], data=[];
function add(x,y,z,kind,seed,size,brightness,c){data.push(x,y,z,kind,seed,size,brightness,...c)}
function gold(v){return colors[Math.min(colors.length-1,Math.floor(v*colors.length))]}
const quality=innerWidth<650?.72:1.07;
// A soft cloud of drifting stardust beneath the suspended tree, without a floor.
for(let i=0;i<Math.floor(11000*quality);i++){
  const a=rand()*TAU,r=Math.sqrt(rand())*5.8,falloff=Math.exp(-r*r*.095);
  add(Math.cos(a)*r,-2.83+(rand()-.5)*1.9,Math.sin(a)*r,0,rand(),.48+rand()*.85,.035+rand()*.14*falloff,gold(rand()*.64));
}
// Build thin, curving boughs with secondary needles, then add light strands and ornaments.
const layerCount=12;
const iceColors=[[.25,.48,.86],[.49,.73,1],[.74,.87,1],[.91,.96,1],[1,.91,.72]];
function ice(){const v=rand();return iceColors[Math.min(4,Math.floor(v*5))];}
function boughPoint(h,azimuth,along,bend=0){
  const radius=2.59*Math.pow(1-h,1.03)+.095;
  const r=radius*along;
  const a=azimuth+bend*along+.12*Math.sin(along*3.14);
  const base=-2.14+h*4.43;
  const y=base+.39*(1-along)-.13*Math.sin(along*3.14159)+.10*Math.pow(along,7);
  return [Math.cos(a)*r,y,Math.sin(a)*r];
}
for(let tier=0;tier<layerCount;tier++){
  const h=tier/(layerCount-1);const branchCount=Math.round(20-10*h);
  const radius=2.59*Math.pow(1-h,1.03)+.095;
  for(let j=0;j<branchCount;j++){
    const azimuth=j/branchCount*TAU+tier*.47+(rand()-.5)*.16;
    const bend=(rand()-.5)*.23;
    const amount=Math.floor(quality*(88+1380*Math.pow(1-h,.72)));
    for(let k=0;k<amount;k++){
      const along=.08+Math.pow(rand(),.59)*.92;
      const [x,y,z]=boughPoint(h,azimuth,along,bend);
      const secondary=(rand()-.5)*(.095+.17*Math.sin(along*Math.PI))*(1-.4*h);
      const needleAngle=azimuth+Math.PI*.5;
      const jitter=(rand()-.5)*.07;
      const tip=.3+.7*along;
      add(x+Math.cos(needleAngle)*secondary+jitter,y+(rand()-.5)*(.10+.07*tip),z+Math.sin(needleAngle)*secondary+jitter,1,rand(),.74+Math.pow(rand(),4.8)*2.30,.26+rand()*.68,ice());
    }
    // Highlight the tapered bough and its delicate branchlets, creating visible silver contours.
    for(let k=0;k<Math.floor(260*quality*(.2+.8*(1-h)));k++){
      const along=.14+rand()*.86;const [x,y,z]=boughPoint(h,azimuth,along,bend);const spread=(rand()-.5)*.021;
      add(x+spread,y+(rand()-.5)*.026,z+spread,1,rand(),.81+rand()*.86,.44+rand()*.52,[.74,.87,1]);
    }
    for(let twig=1;twig<5;twig++){
      const along=.27+twig*.14;const [x,y,z]=boughPoint(h,azimuth,along,bend);
      const span=radius*.13*(1-along)+.04;
      for(const side of [-1,1]) for(let k=0;k<Math.floor(36*quality*(.25+.75*(1-h)));k++){
        const v=rand(),a=azimuth+side*.76;add(x+Math.cos(a)*span*v,y+.11*v-.035*Math.sin(v*Math.PI)+(rand()-.5)*.032,z+Math.sin(a)*span*v,1,rand(),.70+rand()*1.15,.32+rand()*.66,ice());
      }
    }
  }
}
// Several luminous filaments spiral from the ground to the crown, like long-exposure light painting.
for(let i=0;i<Math.floor(34000*quality);i++){
  const h=rand(),lane=i%4;const turns=6.25;const theta=h*TAU*turns+lane*.037;
  const radius=2.72*Math.pow(1-h,.99)+.04 + .035*Math.sin(h*TAU*8.);
  const y=-2.08+h*5.1+(lane-1.5)*.021+.065*Math.sin(theta*2.);
  const jitter=(rand()-.5)*.017;
  add(Math.cos(theta)*(radius+jitter),y+(rand()-.5)*.012,Math.sin(theta)*(radius+jitter),2,h,.82+rand()*.66,(.61+rand()*.48)*(1.-.32*h),lane===0?[.80,.93,1]:[.53,.79,1]);
}
// Delicate tiered ribbons unfold into scalloped strands in the rose phase.
for(let tier=0;tier<9;tier++){
  const h=(tier+.5)/9.8,r=2.66*Math.pow(1-h,1.02)+.06,y=-2.15+h*4.53;
  for(let j=0;j<Math.floor(1250*quality);j++){
    const a=rand()*TAU,lane=j%3,rr=r+(lane-1)*.027+(rand()-.5)*.014;
    add(Math.cos(a)*rr,y+.035*Math.sin(a*5+h*8.)+(lane-1)*.017,Math.sin(a)*rr,15,h,.62+rand()*.74,.42+rand()*.5,[.68,.84,1]);
  }
}
const starR=.39,starY=3.02;
for(let i=0;i<2300;i++){
  const a=rand()*TAU,segment=a/(Math.PI/5),n=Math.floor(segment),f=segment-n,angle=n*Math.PI/5+Math.PI/2,next=angle+Math.PI/5,r1=n%2?starR*.43:starR,r2=n%2?starR:starR*.43;
  const k=rand()<.71?.85+rand()*.15:Math.sqrt(rand());let x=(Math.cos(angle)*r1*(1-f)+Math.cos(next)*r2*f)*k;let y=(Math.sin(angle)*r1*(1-f)+Math.sin(next)*r2*f)*k;
  add(x,starY+y,(rand()-.5)*.09,3,rand(),.72+rand()*1.23,.31+rand()*.65,[.79,.93,1]);
}
add(0,starY,.07,7,.5,113,.85,[.73,.91,1]);
add(0,starY,.07,13,.5,113,.78,[.76,.93,1]);
for(let i=0;i<260;i++){const lag=i/260;add(0,starY,.07,12,lag,1.2+Math.pow(1-lag,2)*5.2,.52+rand()*.45,[.68,.87,1]);}
for(let i=0;i<2400;i++){const x=(rand()-.5)*24,y=(rand()-.5)*14,z=(rand()-.5)*16;add(x,y,z,4,rand(),.88+Math.pow(rand(),4)*3.5,.13+rand()*.45,gold(.32+rand()*.65));}
// Tiny silver-white flakes at varying depths, softly distributed through the surrounding sky.
for(let i=0;i<Math.floor(2350*quality);i++){
  const angle=rand()*TAU,radius=Math.sqrt(rand())*10.8;
  add(Math.cos(angle)*radius,(rand()-.5)*18,Math.sin(angle)*radius,14,rand(),1.24+Math.pow(rand(),1.7)*1.40,.46+rand()*.44,[.90,.95,1.]);
}
// Crystal ornaments and glints are anchored to the visible outer surface of each tier.
for(let j=0;j<68;j++){
  const tier=Math.floor(j/6)%11,h=.085+(tier+.1+rand()*.65)/12.9;
  const a=j*2.39996+.35;const [x,y,z]=boughPoint(h,a,.81+rand()*.12,.08);
  const kind=[8,9,10,11][j%4];const color=kind===8||kind===11?[1,.72,.25]:kind===9?(j%3===0?[.46,.86,1]:[1,.37,.53]):[.75,.94,1];
  const size=(kind===10?17:kind===8?19:16)*(1-.24*h);
  add(x,y-.07,z,kind,rand(),size,.86,color);
}
for(let i=0;i<Math.floor(720*quality);i++){
  const h=rand(),a=rand()*TAU,[x,y,z]=boughPoint(h,a,.44+rand()*.55);
  add(x,y,z,5,rand(),2.8+Math.pow(rand(),3)*11.2,.45+rand()*.55,rand()<.17?[1,.84,.55]:[.70,.89,1]);
}
const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);const count=data.length/10;
for(const [name,size,offset] of [['aPosition',3,0],['aData',4,3],['aColor',3,7]]){const l=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,size,gl.FLOAT,false,40,offset*4)}
const uniforms={};for(const name of ['uTime','uStage','uSnowTime','uYaw','uScatter','uPulse','uFlash','uDpr','uAspect','uMobile','uHeight','uRose','uTreeGlow','uGlowRose','uCrownCue'])uniforms[name]=gl.getUniformLocation(program,name);
for(const [name,table] of [['uFallArc',fallArc],['uRunwayArc',runwayArc],['uSpiralArc',spiralArc]])gl.uniform1fv(gl.getUniformLocation(program,name+'[0]'),table);
gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.clearColor(0,0,0,0);
// WebKit can change the CSS viewport after the canvas is initialized, particularly
// when an in-app browser shows or hides its toolbars. Use the current CSS dimensions
// and the actual GPU drawing buffer, which need not match the requested attributes.
const maxViewport=gl.getParameter(gl.MAX_VIEWPORT_DIMS);
const maxBuffer=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
let dpr=1,sceneWidth=0,sceneHeight=0,requestedDpr=0,viewportWidth=0,viewportHeight=0;
function resize(){
  const width=canvas.clientWidth,height=canvas.clientHeight;
  if(width<1||height<1||gl.isContextLost())return false;
  mobile=width<760&&height>width*1.15;
  const resolution=Math.min(devicePixelRatio||1,mobile?1.65:2,maxViewport[0]/width,maxViewport[1]/height,maxBuffer/Math.max(width,height),Math.sqrt((mobile?1800000:5000000)/(width*height)));
  if(width!==sceneWidth||height!==sceneHeight||resolution!==requestedDpr){
    sceneWidth=width;sceneHeight=height;requestedDpr=resolution;
    const allocate=ratio=>{
      const backingWidth=Math.max(1,Math.round(width*ratio)),backingHeight=Math.max(1,Math.round(height*ratio));
      if(canvas.width!==backingWidth)canvas.width=backingWidth;
      if(canvas.height!==backingHeight)canvas.height=backingHeight;
    };
    allocate(resolution);
    const actualRatio=Math.min(gl.drawingBufferWidth/width,gl.drawingBufferHeight/height);
    if(actualRatio>0&&actualRatio<resolution*.98)allocate(actualRatio);
  }
  const bufferWidth=gl.drawingBufferWidth,bufferHeight=gl.drawingBufferHeight;
  if(bufferWidth<1||bufferHeight<1)return false;
  if(bufferWidth!==viewportWidth||bufferHeight!==viewportHeight){
    viewportWidth=bufferWidth;viewportHeight=bufferHeight;
    gl.viewport(0,0,bufferWidth,bufferHeight);
  }
  dpr=Math.min(bufferWidth/width,bufferHeight/height);
  return true;
}
const aurora=document.querySelector('.aurora'),treeBloom=document.querySelector('#treeBloom');
// Critically damped motion preserves velocity through a change of gesture without overshooting.
function settle(value,velocity,target,dt,rate){const displacement=value-target,combined=velocity+rate*displacement,decay=Math.exp(-rate*dt);return [target+(displacement+combined*dt)*decay,(velocity-rate*combined*dt)*decay];}
const snowfallStart=performance.now();
function animate(now){
  if(cardVisible||!resize()){last=now;requestAnimationFrame(animate);return;}
  const dt=Math.min((now-last)/1000,.05)||0;last=now;const t=openingTime(now);
  [scatter,scatterVelocity]=settle(scatter,scatterVelocity,targetScatter,dt,4.4);[rose,roseVelocity]=settle(rose,roseVelocity,targetRose,dt,3.8);[yaw,yawVelocity]=settle(yaw,yawVelocity,targetYaw,dt,9.0);pulse*=Math.exp(-dt*1.2);flash*=Math.exp(-dt*1.8);
  const crownCue=showStarted&&!reduce?glowEnvelope(t-TREE_READY,.035,.07,.34):0;
  const landingGlow=showStarted&&!reduce?glowEnvelope(t-DESCENT_END,.105,.16,LANDING_GLOW_DURATION):0;
  // A gentle, one-time arrival glow only; gesture color changes have no brightness pulse.
  const treeGlow=landingGlow*.42,glowRose=rose;
  treeBloom.style.opacity=(treeGlow*(1-.70*scatter)).toFixed(3);
  treeBloom.style.setProperty('--bloom-rgb',`${Math.round(244+11*glowRose)},${Math.round(218-77*glowRose)},${Math.round(164+49*glowRose)}`);

  gl.clear(gl.COLOR_BUFFER_BIT);for(const [n,v] of Object.entries({uTime:t,uStage:stageTime(t),uSnowTime:reduce?0:(now-snowfallStart)/1000,uYaw:yaw,uScatter:scatter,uPulse:pulse,uFlash:flash,uDpr:dpr,uAspect:sceneWidth/sceneHeight,uMobile:mobile?1:0,uHeight:sceneHeight,uRose:rose,uTreeGlow:treeGlow,uGlowRose:glowRose,uCrownCue:crownCue}))gl.uniform1f(uniforms[n],v);
  gl.drawArrays(gl.POINTS,0,count);
  aurora.style.setProperty('--rose-stage',rose.toFixed(3));
  renderFireworks(t);updateWriting(t);requestAnimationFrame(animate);
}
last=performance.now();requestAnimationFrame(animate);
}else{document.querySelector('#fallback').hidden=false;updateWriting(SHOW_END+1)}
let dragStart=null,dragYaw=0,scatterTimer;
function setScatter(value){clearTimeout(scatterTimer);targetScatter=value;}
function lightStars(){pulse=2;flash=1.8;}
window.addEventListener('tree-gesture',event=>{if(!showStarted)return;const {action,delta,grip}=event.detail;switch(action){case 'scatter':setScatter(1);break;case 'gather':setRoseMode(0);setScatter(0);break;case 'rotate':if(grip==='fist'){setScatter(0);setRoseMode(0);}if(Number.isFinite(delta))targetYaw+=delta;break;case 'rose-rotate':if(targetRose>.5&&Number.isFinite(delta))targetYaw+=delta;break;case 'sparkle':lightStars();break;case 'rose':setRoseMode(1);setScatter(0);break;}});canvas.addEventListener('pointerdown',e=>{if(!showStarted)return;dragStart={x:e.clientX,y:e.clientY};dragYaw=targetYaw;canvas.setPointerCapture(e.pointerId)});canvas.addEventListener('pointermove',e=>{if(dragStart)targetYaw=dragYaw+(e.clientX-dragStart.x)*.008});canvas.addEventListener('pointerup',e=>{if(dragStart&&Math.hypot(e.clientX-dragStart.x,e.clientY-dragStart.y)<8){lightStars();setScatter(1);scatterTimer=setTimeout(()=>setScatter(0),850)}dragStart=null});canvas.addEventListener('pointercancel',()=>dragStart=null);
document.querySelector('#scatter').addEventListener('click',()=>{if(!showStarted)return;setScatter(targetScatter>.5?0:1);if(!targetScatter)setRoseMode(0);notify(targetScatter?'星くずが広がりました。もう一度押すと戻ります。':'星くずが集まります。')});document.querySelector('#replay').addEventListener('click',()=>{setScatter(0);scatter=0;targetYaw=0;yaw=0;scatterVelocity=roseVelocity=yawVelocity=0;pulse=0;flash=0;targetRose=0;rose=0;updateWriting(0);document.querySelector('#card').classList.remove('is-visible');restartShow()});
const cardDialog=document.querySelector('#cardDialog'),cardTitle=document.querySelector('#cardTitle'),experience=document.querySelector('.experience');
// Decode the handwriting face early, long before the opening animation reaches the card.
if(document.fonts)document.fonts.load('500 16px "Yozai Card"').catch(()=>{});
document.querySelector('#card').addEventListener('click',()=>{
  if(cardDialog.open)return;
  cardDialog.showModal();cardVisible=true;experience.classList.add('is-card-open');
  if(document.activeElement!==cardTitle)cardTitle.focus({preventScroll:true});
});
cardDialog.querySelector('.close').addEventListener('click',()=>cardDialog.close());
cardDialog.addEventListener('click',event=>{if(event.target===cardDialog)cardDialog.close()});
cardDialog.addEventListener('close',()=>{cardVisible=false;experience.classList.remove('is-card-open');});
const sound=document.querySelector('#sound'),music=document.querySelector('#backgroundMusic');
let wantsMusic=true,awaitingAudioGesture=true,playRequest=0,launchTimer;
function syncMusic(){const audible=!music.paused&&!music.muted&&!music.ended;sound.setAttribute('aria-pressed',String(audible));sound.setAttribute('aria-label',audible?'音楽を一時停止':'音楽を再生');sound.classList.toggle('is-playing',audible);}
function seekStart(){try{music.currentTime=0;}catch{}}
function beginShow(){if(showStarted)return;start=performance.now();last=start;introTime=0;introMusicSync=false;showStarted=true;}
function syncPlayingMusic(){
  clearTimeout(launchTimer);beginShow();awaitingAudioGesture=false;
  if(!wantsMusic||music.paused||reduce||introTime>=SHOW_END)return;
  // When a browser requires a touch or the audio takes time to buffer, match the
  // playing track to the already-running opening rather than restarting the tree.
  const elapsed=Math.max(introTime,(performance.now()-start)/1000);
  if(elapsed<SHOW_END&&Math.abs(music.currentTime-elapsed)>.35){
    try{music.currentTime=elapsed;}catch{}
  }
  lastAudioTime=music.currentTime;lastAudioAdvance=performance.now();
  introMusicSync=Math.abs(music.currentTime-elapsed)<.5;
}
async function startShowWithMusic(){
  if(!wantsMusic){beginShow();return;}
  const request=++playRequest;clearTimeout(launchTimer);
  // An unavailable or delayed audio stream never leaves the visitor on a waiting screen.
  launchTimer=setTimeout(()=>{if(request===playRequest)beginShow();},650);
  music.muted=false;
  try{await music.play();if(request===playRequest)syncPlayingMusic();}
  catch(error){if(request===playRequest){beginShow();awaitingAudioGesture=error.name==='NotAllowedError';if(!awaitingAudioGesture&&error.name!=='AbortError')notify('音楽を読み込めませんでした。');}}
  finally{if(request===playRequest){clearTimeout(launchTimer);syncMusic();}}
}
function restartShow(){showStarted=false;introMusicSync=false;music.pause();seekStart();syncMusic();startShowWithMusic();}
music.volume=.78;music.addEventListener('play',syncMusic);
music.addEventListener('playing',()=>{if(wantsMusic)syncPlayingMusic();syncMusic();});
music.addEventListener('waiting',()=>{introMusicSync=false;});
music.addEventListener('pause',()=>{introMusicSync=false;syncMusic();});
music.addEventListener('volumechange',syncMusic);
music.addEventListener('error',()=>{syncMusic();beginShow();notify('音楽を読み込めませんでした。もう一度お試しください。');});
sound.addEventListener('click',()=>{
  if(!music.paused){wantsMusic=false;awaitingAudioGesture=false;playRequest++;clearTimeout(launchTimer);music.pause();beginShow();syncMusic();return;}
  wantsMusic=true;startShowWithMusic();
});
// The first interaction also unlocks audio on browsers that block audible autoplay.
document.addEventListener('click',event=>{if(!event.isTrusted||!awaitingAudioGesture||!wantsMusic||event.target.closest?.('#sound,#replay'))return;startShowWithMusic();},true);
startShowWithMusic();
