import {painter} from './animation-engine.mjs';
export const DEFAULT_CHILDREN=[{skin:'Wraith',role:'Implementer',activity:'Working'},{skin:'Aeon',role:'Researcher',activity:'Research'},{skin:'Seraph',role:'Verifier',activity:'Scanning'},{skin:'Relic',role:'Recovery',activity:'Repairing'}];
export const ROLES=['Implementer','Researcher','Verifier','Recovery','Planner','Designer','Analyst','Browser agent','Document agent','Security','Creative agent','Computer use'];
export const PHASES=[
['Planning',0,'Thinking',['Thinking','Sleeping','Sleeping','Sleeping']],
['Spawn specialists',3,'Spawning',['Materialize','Materialize','Materialize','Sleeping']],
['Research and implementation',3,'Working',['Working','Research','Thinking','Sleeping']],
['Absorb research',3,'Absorbing',['Working','Success','Scanning','Sleeping']],
['Detect a failed check',4,'Repairing',['Error','Success','Scanning','Repairing']],
['Recover and retest',4,'Scanning',['Working','Success','Scanning','Success']],
['Independent verification',3,'Scanning',['Success','Success','Scanning','Sleeping']],
['Merge verified results',3,'Merging',['Merging','Merging','Merging','Sleeping']],
['Compact and checkpoint',0,'Compacting',['Sleeping','Sleeping','Sleeping','Sleeping']],
['Verified completion',0,'Success',['Success','Success','Success','Success']]];
export function mini(e,a,time){
const P=painter(16,18),{oval,put,line,poly,ring}=P;
let cy=-2+Math.round(Math.sin(time*2)*.65);
if(a==='Sleeping'){oval(0,2,2,2,3);put(0,2,5);return P.g}
if(e==='Seraph'){for(let d of [-1,1])poly([[d*2,cy],[d*7,cy-4],[d*6,cy+3],[d*2,cy+4]],3);ring(0,cy-5,4,1,4)}
if(e==='Wraith'){for(let d of [-1,1])poly([[0,cy-4],[d*4,cy],[d*7,cy+6],[d*3,cy+3],[0,cy+5]],2)}
if(e==='Vesper'){oval(-1,cy,4.8,4,3);oval(2,cy-1,3.7,3.1,0)}
else {oval(0,cy,4,4,3);oval(0,cy,2.6,2.5,1)}
if(e==='Aeon'){oval(0,cy,1.3,1.3,5)}
else {put(-1,cy-1,5);put(1,cy-1,5)}
if(e==='Relic'){for(let x=-2;x<=2;x+=2)line(x,cy+3,x,cy+5,3)}
if(e==='Ethereal'||e==='Wraith'||e==='Vesper'){line(0,cy+4,Math.sin(time*3)*2,cy+7,3)}
if(a==='Working'){line(-5,cy+2,-4,5,4);line(5,cy+2,4,5,4);for(let x=-3;x<=3;x++)put(x,5,3);line(-3,6,3,6,2);put(Math.floor(time*4)%5-2,5,5)}
if(a==='Research'||a==='Absorbing'){for(let d of [-1,1]){line(d*3,cy-2,d*6,cy-6,3);oval(d*6,cy-6,1,1,5)}}
if(a==='Scanning'){ring(0,cy,6,6,2);line(-6,cy-4+Math.floor(time*4)%9,6,cy-4+Math.floor(time*4)%9,4)}
if(a==='Repairing'){for(let i=0;i<5;i++){let q=i*1.7+time;put(Math.cos(q)*6,cy+Math.sin(q)*6,4)}}
if(a==='Thinking'){put(-5,cy-5,4);put(5,cy-5,4);put(0,cy-7,5)}
if(a==='Success'){put(-5,-7,5);put(5,-7,5);put(0,-8,4)}
if(a==='Error'){put(1,cy-1,0);put(5,cy+4,4)}
if(a==='Merging'){line(-6,5,0,7,3);line(6,5,0,7,3)}
return P.g;
}
