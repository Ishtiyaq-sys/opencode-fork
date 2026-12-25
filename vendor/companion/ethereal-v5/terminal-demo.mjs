#!/usr/bin/env node
import {Studio} from './src/studio.mjs';
import {SKINS,ACTS} from './src/entities.mjs';
import {THEMES} from './src/themes.mjs';
import {ROLES} from './src/child-agents.mjs';
import {ansi,ascii} from './src/renderers.mjs';
import readline from 'node:readline';
const args=process.argv.slice(2),arg=(key,def)=>{let i=args.indexOf(key);return i>=0?args[i+1]??def:def};
if(args.includes('--help')){console.log('node terminal-demo.mjs [--skin Ethereal] [--level 3] [--activity Idle] [--theme Spectral] [--children 3] [--once] [--ascii]\nKeys: 1–6 skin; ←/→ activity; ↑/↓ level; t theme; c color; m pause; e evolution; a activities; w workflow; +/− children; tab child; r role; s child skin; v child activity; space talk; x reset; q quit.');process.exit(0)}
let valid=(x,arr,def)=>arr.includes(x)?x:def;
let studio=new Studio({skin:valid(arg('--skin','Ethereal'),SKINS,'Ethereal'),action:valid(arg('--activity','Idle'),ACTS,'Idle'),level:Math.max(1,Math.min(10,Math.round(Number(arg('--level',3)))||3)),theme:valid(arg('--theme','Spectral'),Object.keys(THEMES),'Spectral'),count:Math.max(0,Math.min(4,Math.round(Number(arg('--children',3)))||0))});
let fallback=args.includes('--ascii')||process.env.TERM==='dumb'||!!process.env.NO_COLOR;
function draw(f){let width=process.stdout.columns||80,height=process.stdout.rows||40;let renderer=fallback?ascii:ansi;let lines=[];
let compact=width<40||height<28;lines.push(`ETHEREAL SYSTEM / V.05   ${f.skin.toUpperCase()} · ${f.action.toUpperCase()}`.slice(0,width));
if(!compact){lines.push(...renderer(f.g,f.width,f.height,f.palette).split('\n'));}
else lines.push(`[${f.skin}] ${f.form} · ${f.children.length} children`);
lines.push(`${String(f.level).padStart(2,'0')}/10 ${f.form}  ${'█'.repeat(f.level)}${'░'.repeat(10-f.level)}`.slice(0,width));lines.push(f.description.slice(0,width));
if(f.operation)lines.push(`${f.operation} ${Math.round(f.fraction*100)}%`);
if(f.phase)lines.push('WORKFLOW: '+f.phase);
if(!compact&&height>=38&&f.children.length){let capacity=Math.max(1,Math.min(f.children.length,Math.floor(width/19)));for(let i=0;i<f.children.length;i+=capacity){let batch=f.children.slice(i,i+capacity),arts=batch.map(c=>renderer(c.g,c.width,c.height,c.palette).split('\n'));for(let j=0;j<9;j++)lines.push(arts.map(a=>a[j]).join('   '));lines.push(batch.map(c=>`${Number(studio.cfg.selected)===c.id?'*':' '}${c.role}`.slice(0,16).padEnd(16)).join('   '));lines.push(batch.map(c=>c.activity.slice(0,16).padEnd(16)).join('   '));}}
else for(let c of f.children)lines.push(` ${Number(studio.cfg.selected)===c.id?'*':'·'} Child ${c.id+1} ${c.skin} / ${c.role} / ${c.activity}`.slice(0,width));
lines.push('1–6 skin | ←→ activity | ↑↓ level | t theme | c color');lines.push('a activities | e evolve | w workflow | m pause | +/- child');lines.push('tab child | r role | s skin | v activity | space talk | x reset | q exit');
let output=lines.slice(0,Math.max(1,height-1)).join('\n');if(args.includes('--once')||!process.stdout.isTTY){console.log(output);return}process.stdout.write('\x1b[H'+output.split('\n').map(l=>l+'\x1b[K').join('\n')+'\x1b[J')}
if(args.includes('--once')||!process.stdin.isTTY||!process.stdout.isTTY){draw(studio.frame());process.exit(0)}
let exiting=false,timer;function cleanup(){if(exiting)return;exiting=true;clearInterval(timer);if(process.stdin.isTTY)process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l')}
process.stdout.write('\x1b[?1049h\x1b[?25l');readline.emitKeypressEvents(process.stdin);process.stdin.setRawMode(true);process.stdin.resume();
const cycle=(a,x,d=1)=>a[(a.indexOf(x)+d+a.length)%a.length];
process.stdin.on('keypress',(str,key)=>{let c=studio.cfg,k=key?.name??str;if(k==='q'||key?.ctrl&&k==='c'){cleanup();process.exit(0)}let p={};if(/^[1-6]$/.test(str||''))p.skin=SKINS[Number(str)-1];else if(k==='right'||k==='left'){p.action=cycle(ACTS,c.action,k==='right'?1:-1);p.mode='Manual'}else if(k==='up'||k==='down'){p.level=Math.max(1,Math.min(10,c.level+(k==='up'?1:-1)));p.mode='Manual'}else if(k==='t')p.theme=cycle(Object.keys(THEMES),c.theme);else if(k==='c')p.colorMode=c.colorMode==='Task-aware'?'Fixed':'Task-aware';else if(k==='m')p.speed=c.speed==='0'?'1':'0';else if(k==='a'||k==='e'||k==='w'){let next={a:'Activities',e:'Evolution',w:'Workflow'}[k];p.mode=c.mode===next?'Manual':next}else if(str==='+'||str==='='){p.count=Math.min(4,c.count+1);p.selected=String(Math.max(0,p.count-1));p.action='Spawning';p.mode='Manual'}else if(str==='-'){p.count=Math.max(0,c.count-1);p.selected=String(Math.max(0,p.count-1));p.action='Merging';p.mode='Manual'}else if(k==='tab'&&c.count)p.selected=String((Number(c.selected)+1)%c.count);else if(['r','s','v'].includes(k)&&c.count){let field={r:'role',s:'skin',v:'activity'}[k],arr={r:ROLES,s:SKINS,v:ACTS}[k];p.children=c.children.map((ch,i)=>i===Number(c.selected)?{...ch,[field]:cycle(arr,ch[field])}:ch);p.mode='Manual'}else if(k==='space'){p.action='Talking';p.mode='Manual'}else if(k==='x')studio.reset();studio.set(p);draw(studio.frame())});
for(let sig of ['SIGINT','SIGTERM','SIGHUP'])process.on(sig,()=>{cleanup();process.exit(0)});process.on('exit',cleanup);process.stdout.on('resize',()=>draw(studio.frame()));draw(studio.frame());timer=setInterval(()=>{if(Number(studio.cfg.speed)>0)draw(studio.tick(.125))},125);
