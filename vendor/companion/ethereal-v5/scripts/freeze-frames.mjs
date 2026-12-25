// Maintainer-only baseline generator. Never run simply to make a regression pass.
import fs from 'node:fs';import crypto from 'node:crypto';import {SKINS,ACTS,THEMES,transform,mini,palette} from '../src/index.mjs';
const times=[0,.125,1.5,2.75,3.5,4.5,5.75],out={note:'Hashes sampled from the packaged transcription of the approved V5 code, not independently captured from the original chat runtime.',times,parent:{},child:{},palette:{}};
const hash=g=>crypto.createHash('sha256').update(g).digest('hex');
for(let s of SKINS)for(let a of ACTS){for(let l=1;l<=10;l++)for(let t of times)out.parent[`${s}|${l}|${a}|${t}`]=hash(transform(s,a,l,t).g);for(let t of times)out.child[`${s}|${a}|${t}`]=hash(mini(s,a,t));for(let th of Object.keys(THEMES))for(let cm of ['Task-aware','Fixed'])out.palette[`${s}|${a}|${th}|${cm}`]=palette(s,a,th,cm)}
fs.writeFileSync(new URL('../reference/frame-hashes.json',import.meta.url),JSON.stringify(out,null,2)+'\n');console.log(Object.keys(out.parent).length,'parent,',Object.keys(out.child).length,'child,',Object.keys(out.palette).length,'palette fixtures');
