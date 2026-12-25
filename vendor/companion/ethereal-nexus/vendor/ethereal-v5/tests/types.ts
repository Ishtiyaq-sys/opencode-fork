import {Studio, cells, transform, palette, type Frame, type Config} from '../src/index.mjs';
import {body} from '../src/animation-engine.js';
const c:Partial<Config>={skin:'Wraith',level:10,action:'Repairing'};
const s=new Studio(c);const f:Frame=s.tick();cells(f.g,f.width,f.height,f.palette);transform('Ethereal','Compacting',7,3);palette('Seraph','Scanning','Spectral','Task-aware');body('Aeon','Idle',1,0);
import { mountCompanion, LiveCompanion, composeView, openTuiCellSink, type Snapshot } from '../src/production.mjs';
const snapshot:Snapshot={sessionId:'s',revision:1,activity:'Compacting',operation:{id:'op',phase:'running'},children:[{id:'child',activity:'Research'}]};
const live=new LiveCompanion({skin:'Seraph',fps:8});live.ingest(snapshot);composeView(live.frame(),live.settings,80,40);
const sink=openTuiCellSink({getSize:()=>({width:80,height:40}),getBuffer:()=>({setCell(){}}),fromHex:c=>c,requestRender(){}});
const handle=mountCompanion({...sink,subscribe(fn){fn(snapshot);return()=>{}}});handle.configure({placement:'Network'});handle.dispose();
