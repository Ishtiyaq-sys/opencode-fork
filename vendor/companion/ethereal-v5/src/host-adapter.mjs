// Host integration boundary. Owns no terminal screen, model, or execution state.
import {LiveCompanion,safeText} from './live.mjs';
import {composeView,CellDiff} from './view.mjs';
export function mountCompanion(host,options={}){
 if(!host||typeof host.getSize!=='function'||typeof host.setCell!=='function'||typeof host.subscribe!=='function')throw TypeError('getSize, setCell and subscribe required');
 const clock=options.clock??(()=>performance.now()),timer=options.timer??{set:(fn,ms)=>setTimeout(fn,ms),clear:id=>clearTimeout(id)},live=new LiveCompanion(options.settings??{},clock),diff=new CellDiff();
 let token=null,disposed=false,visible=true,lastView=null,unsub=()=>{},lastSize='',drawing=false,dirty=false,questionController=null;
 const report=e=>{try{host.onError?.(e)}catch{ /* an error reporter cannot break the host UI */ }};
 function stop(){if(token!==null){timer.clear(token);token=null}}
 function draw(){
  if(disposed||!visible)return;if(drawing){dirty=true;return}stop();drawing=true;
  try{let {width,height}=host.getSize(),size=width+'x'+height;if(lastSize!==size){diff.invalidate();lastSize=size}let frame=live.frame();lastView=composeView(frame,live.settings,width,height);diff.draw(lastView,host);host.onFrame?.(frame)}catch(e){diff.invalidate();report(e)}finally{drawing=false}
  if(!disposed&&visible&&(dirty||live.needsTick())){dirty=false;token=timer.set(()=>{token=null;draw()},1000/live.settings.fps)}
 }
 function ingest(s){if(disposed)return false;try{if(live.ingest(s)){draw();return true}}catch(error){report(error)}return false}
 try{unsub=host.subscribe(ingest)??(()=>{});if(typeof unsub!=='function')throw TypeError('subscribe must return cleanup')}catch(e){stop();live.dispose();disposed=true;throw e}
 draw();
 function selectChild(id){if(disposed)return false;let ok=live.selectChild(id);if(ok){host.onSelectChild?.(id);draw()}return ok}
 function abortQuestion(){questionController?.abort();questionController=null}
 return {ingest,selectSession(id){if(disposed)return;abortQuestion();live.selectSession(id);diff.invalidate();draw()},configure(patch){if(disposed)return;let p=live.configure(patch);if(!p.enabled)abortQuestion();try{let saved=host.saveSettings?.(p);if(saved&&typeof saved.catch==='function')saved.catch(report)}catch(e){report(e)}draw();return p},resize(){diff.invalidate();draw()},setVisible(v){if(disposed)return;visible=!!v;if(!visible)stop();else{diff.invalidate();draw()}},selectChild,activate(x,y){let hit=lastView?.hits.find(r=>x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height);if(!hit||disposed||!visible)return false;if(hit.kind==='child')return selectChild(hit.id);host.onOpenCompanion?.(live.snapshot?.sessionId);return true},async ask(question){if(disposed||!live.snapshot||!live.settings.enabled)throw Error('companion unavailable');let q=safeText(question,2000).trim();if(!q)throw Error('question required');if(typeof host.askCompanion!=='function')throw Error('host has not connected companion Q&A');abortQuestion();let controller=new AbortController();questionController=controller;try{let answer=await host.askCompanion({sessionId:live.snapshot.sessionId,agentId:live.selected,question:q,readOnly:true,contextBudget:4096,signal:controller.signal});if(controller.signal.aborted)throw Error('companion request cancelled');return answer}finally{if(questionController===controller)questionController=null}},getSettings(){return {...live.settings}},getSelected(){return live.selected},dispose(){if(disposed)return;disposed=true;stop();abortQuestion();try{unsub()}finally{live.dispose();diff.invalidate();lastView=null}}};
}
// Adapter for a host-owned FrameBufferRenderable. The host remains responsible
// for placement, requestRender scheduling, buffer resizing and destruction.
export function openTuiCellSink({getBuffer,getSize,fromHex,requestRender}){const colors=new Map();const rgba=c=>{if(!colors.has(c)){if(colors.size>=256)colors.clear();colors.set(c,fromHex(c))}return colors.get(c)};return {getSize,setCell(x,y,char,fg,bg){getBuffer().setCell(x,y,char,rgba(fg),rgba(bg),0)},requestRender}}
