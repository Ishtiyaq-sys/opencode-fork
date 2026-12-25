// Optional, newly implemented interpretations of the approved experimental sketches.
// Never replace the immutable V5 renderer or its reference fixtures.
import { W,H } from './entities.mjs';
import { body,painter,smooth,hash } from './animation-engine.mjs';
import { mini } from './child-agents.mjs';
export const EXPERIMENTS=['Hive consciousness','Neural bloom','Shadow traversal','Celestial shield','Model reconstruction','Memory orbit','Agent fusion','Transcendence burst'];
export function experimentalFrame(skin,name,level,t){
 const p=painter(),{g,put,oval,ring,line,poly}=p;let k=(t%4)/4,q=Math.sin(k*Math.PI),b=body(skin,'Idle',level,t);g.set(b);
 if(name==='Hive consciousness'||name==='Agent fusion'){
  g.set(body(skin,name==='Hive consciousness'?'Spawning':'Merging',level,t));
  for(let i=0;i<3;i++){let d=i-1,x=d*(name==='Hive consciousness'?6+10*smooth(k):16-10*smooth(k)),y=10+Math.abs(d)*2;oval(x,y,2.3,2.6,3);oval(x,y,1.4,1.4,1);put(x-1,y,5);put(x+1,y,5)}
 }else if(name==='Neural bloom'){
  for(let i=0;i<6;i++){let a=i*Math.PI/3-.5,r=8+8*q,x=Math.cos(a)*r,y=Math.sin(a)*r-3;line(Math.cos(a)*6,Math.sin(a)*6-3,x,y,2,2);oval(x,y,2.5,2,3);oval(x,y,1,1,5)}
 }else if(name==='Shadow traversal'){
  g.fill(0);for(let y=0;y<H;y++)for(let x=0;x<W;x++){let c=b[y*W+x];if(c){let h=hash(x,y);if(h<q*.4)continue;put(x-W/2+Math.sin(t*1.5)*5+h*q*3,y-H/2+q*h*4,c)}}
 }else if(name==='Celestial shield'){
  for(let d of [-1,1]){poly([[d*6,-7],[d*(10+7*q),-12],[d*17,3],[d*9,10]],2);line(d*7,-7,d*16,-10,4);line(d*16,-10,d*17,5,4)}ring(0,-2,15,13,3);
 }else if(name==='Model reconstruction'){
  let y=7+4*q;oval(0,1,3,3,1);line(0,4,0,y,3);oval(0,y,2.5,2.5,4);oval(0,y,1,1,5);for(let d of [-1,1])oval(d*8,10,2,2,3)
 }else if(name==='Memory orbit'){
  for(let i=0;i<7;i++){let a=t*.8+i*6.283/7,r=12+q*4,x=Math.cos(a)*r,y=Math.sin(a)*r*.8-2;oval(x,y,1.7,1.7,3);put(x,y,5)}
 }else if(name==='Transcendence burst'){
  for(let i=0;i<20;i++){let a=i*2.39996,r=6+q*11;put(Math.cos(a)*r,Math.sin(a)*r,3+i%3)}ring(0,-2,8+q*9,8+q*6,2)
 }
 return g;
}
export function enhancedChild(e,a,role,t){let p=painter(16,18),{g,put,oval,line,ring}=p;g.set(mini(e,a,t));let cy=-2;
 if(a==='Materialize'){let f=smooth((t%3)/2);for(let i=0;i<g.length;i++)if(g[i]&&hash(i,7)>f)g[i]=0;put(0,cy,5)}
 if(a==='Spawning'){oval(-5,5,1.2,1.2,3);oval(5,5,1.2,1.2,3)}
 if(a==='Compacting'){let old=g.slice(),s=.3+.7*(1-Math.sin((t%5)/5*Math.PI));g.fill(0);for(let y=0;y<18;y++)for(let x=0;x<16;x++)if(old[y*16+x])put((x-8)*s,(y-9)*s,old[y*16+x]);put(0,0,5)}
 if(a==='Talking'||a==='Listening'){for(let x=-4;x<=4;x++)put(x,6+Math.sin(x+t*6),4)}
 if(a==='Approval'){put(0,-8,5);put(0,-6,4)}
 if(a==='Shielding')ring(0,cy,6,6,4);
 if(a==='Switching'||a==='Evolving'){for(let i=0;i<6;i++){let q=t+i*1.1;put(Math.cos(q)*6,cy+Math.sin(q)*6,3+i%2)}}
 if(a==='Working'&&['Computer use','Browser agent'].includes(role)){line(-6,1,-6,6,4);line(6,1,6,6,4);line(-6,6,6,6,3)}
 if(a==='Working'&&['Document agent','Analyst'].includes(role)){for(let j=0;j<3;j++)line(-3,4+j,3-j,4+j,4)}
 if(a==='Working'&&['Creative agent','Designer'].includes(role)){for(let i=0;i<5;i++)put(-4+i*2,5+Math.sin(t*3+i)*2,3+i%2)}
 if(a==='Working'&&role==='Security')ring(0,cy,6,6,3);
 return g;
}
