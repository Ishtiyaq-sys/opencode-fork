import {W,H,SKINS,ACTS,DESCRIPTIONS} from './entities.mjs';
import {FORMS} from './evolution.mjs';
import {THEMES,palette} from './themes.mjs';
import {transform,blend} from './animation-engine.mjs';
import {DEFAULT_CHILDREN,PHASES,mini} from './child-agents.mjs';
export const defaults=()=>({skin:'Ethereal',action:'Idle',level:3,theme:'Spectral',colorMode:'Task-aware',pixel:'Medium',mode:'Manual',speed:'1',count:3,selected:'0',children:DEFAULT_CHILDREN.map(c=>({...c}))});
export class Studio{
 constructor(config={}){this.cfg={...defaults(),...config};this.t=0;this.local=0;this.lastKey='';this.previous=null;this.latest=null;this.transition=1;}
 set(patch){let old=this.cfg.mode;this.cfg={...this.cfg,...patch};if(old!==this.cfg.mode){this.t=0;this.local=0;this.lastKey=''}return this}
 reset(){Object.assign(this,new Studio());return this}
 tick(dt=.125){let s=Number(this.cfg.speed);if(s>0){this.t+=dt*s;this.local+=dt*s}return this.frame()}
 frame(){let cfg=this.cfg,t=this.t;let phase=cfg.mode==='Workflow'?PHASES[Math.floor(t/4.5)%PHASES.length]:null;
 let A=phase?phase[2]:cfg.mode==='Activities'?ACTS[Math.floor(t/5)%ACTS.length]:cfg.mode==='Evolution'?'Evolving':cfg.action;
 let L=cfg.mode==='Evolution'?1+Math.floor(t/4)%10:cfg.level,n=phase?phase[1]:cfg.count;
 let k=cfg.skin+'|'+A+'|'+L;
 if(k!==this.lastKey){this.previous=this.latest?.slice()??null;this.lastKey=k;this.local=0;this.transition=0}
 if(Number(cfg.speed)===0)this.transition=1;else this.transition=Math.min(1,this.transition+.14);
 let F=transform(cfg.skin,A,L,this.local),g=blend(this.previous,F.g,this.transition);this.latest=g;
 return {skin:cfg.skin,action:A,level:L,form:FORMS[L-1],description:DESCRIPTIONS[A],g,width:W,height:H,palette:palette(cfg.skin,A,cfg.theme,cfg.colorMode),operation:F.operation,fraction:F.fraction,phase:phase?.[0]??null,children:Array.from({length:n},(_,i)=>{let c=cfg.children[i],a=phase?phase[3][i]:A==='Merging'?'Merging':c.activity;return {...c,id:i,activity:a,g:mini(c.skin,a,t+i*.43),width:16,height:18,palette:palette(c.skin,a,cfg.theme,cfg.colorMode)}})};
 }
}
