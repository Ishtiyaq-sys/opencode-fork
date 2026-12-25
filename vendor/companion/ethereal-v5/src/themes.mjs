import {BASE} from './entities.mjs';
export const TASKS={Idle:'#8ab8b0',Materialize:'#a8ded2',Thinking:'#b8a0e9',Research:'#7bbbe9',Working:'#86d7b3',Spawning:'#b7a2f0',Absorbing:'#7fd8db',Compacting:'#9daeea',Repairing:'#efae77',Scanning:'#e6d18c',Evolving:'#d5a9f1',Talking:'#9fd8d2',Sleeping:'#6c8395',Success:'#a6df93',Listening:'#a2ccc5',Approval:'#f2c17e',Shielding:'#8daed1',Switching:'#a7b1f0',Merging:'#9fcfce',Error:'#eb8993'};
export const THEMES={Spectral:['#090e14',null],Monochrome:['#090a0b','#d4d8dc'],'Amber CRT':['#100d08','#e8b95c'],Phosphor:['#07100b','#8ce694'],Arctic:['#081119','#b5e2fa'],Void:['#0d0a17','#bd9af2'],'Blood Moon':['#170b0e','#e78e99'],Solar:['#151008','#ffd289'],Ocean:['#071318','#66d9df'],Sakura:['#170e16','#eab2d2'],Copper:['#15100d','#dca77e'],Obsidian:['#08090c','#8d98ad']};
export const SWATCHES=[['#203b3a','#659b90','#a4d4c6'],['#35383c','#888c90','#e0e0e0'],['#513719','#ad7c36','#e8b95c'],['#22462a','#4e9959','#8ce694'],['#26465c','#77acc9','#b5e2fa'],['#402659','#8762b3','#bd9af2'],['#522730','#a44f5e','#e78e99'],['#63441c','#c49b4e','#ffd289'],['#19474e','#3c929d','#66d9df'],['#563345','#ac7595','#eab2d2'],['#503526','#ad7b58','#dca77e'],['#272b35','#555f72','#8d98ad']];
export function mix(a,b,p){let x=parseInt(a.slice(1),16),y=parseInt(b.slice(1),16);return '#'+[16,8,0].map(s=>Math.round(((x>>s)&255)*(1-p)+((y>>s)&255)*p).toString(16).padStart(2,'0')).join('')}
export function palette(e,a,theme='Spectral',colorMode='Task-aware'){
 let [bg,tint]=THEMES[theme]||THEMES.Spectral;
 let c=tint||BASE[e];
 if(colorMode==='Task-aware'&&theme!=='Monochrome')c=mix(c,TASKS[a]||BASE[e],tint?.38:.65);
 return [bg,mix(bg,c,.24),mix(bg,c,.48),mix(bg,c,.74),c,mix(c,'#ffffff',.56)];
}
