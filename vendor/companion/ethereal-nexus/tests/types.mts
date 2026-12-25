import {mountNexus,compose,normalizeSnapshot,Simulation,parseCommand,openTuiCellSink,type Snapshot,type Host,type Handle} from '../src/index.mjs';
const s:Snapshot={sessionId:'test',revision:1,nodes:[{id:'one',kind:'Research',deps:[]}],agents:[{id:'bot',taskId:'one',skin:'Aeon',activity:'Research'}]};
const f=compose(normalizeSnapshot(s),100,40,{view:'Neural universe'});
const sink=openTuiCellSink({getBuffer:()=>({setCell(_x:number,_y:number,_ch:string,_fg:string,_bg:string){}}),getSize:()=>({width:100,height:40}),fromHex:(s:string)=>s,requestRender(){}});
const host:Host={...sink,subscribe(fn){fn(s);return()=>{}},async requestEdit(r){return r.expectedRevision}};
const h:Handle=mountNexus(host);h.configure({pixel:'Medium'});h.edit({type:'rename',id:'one',name:'Task'});h.dispose();new Simulation().snapshot();parseCommand(':fit');void f;
