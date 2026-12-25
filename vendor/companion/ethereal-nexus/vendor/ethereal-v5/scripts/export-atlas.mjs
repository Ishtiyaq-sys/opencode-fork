import fs from 'node:fs';import {SKINS,ACTS,FORMS,transform,mini,palette} from '../src/index.mjs';
let groups={evolution:[],activity:[],children:[]};
function frame(s,a,l,t,child=false){return {label:child?`${s} / ${a}`:l?`${s} / ${l} ${a}`:`${s} / ${a}`,g:Array.from(child?mini(s,a,t):transform(s,a,l,t).g),palette:palette(s,a),w:child?16:38,h:child?18:36}}
for(let s of SKINS){for(let l=1;l<=10;l++)groups.evolution.push(frame(s,'Idle',l,1.5));for(let a of ACTS){groups.activity.push(frame(s,a,7,a==='Compacting'?3.2:1.5));groups.children.push(frame(s,a,3,1.5,true))}}
fs.writeFileSync(process.argv[2]??'/tmp/ethereal-atlas.json',JSON.stringify(groups));
