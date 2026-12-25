// Pure terminal layout + differential cell writes. No stdout, terminal modes or dependencies.
import { cells,ascii } from './renderers.mjs';
const cell=(char,fg,bg)=>({char,fg,bg});
function printable(s){return Array.from(String(s??'')).map(c=>/^[\x20-\x7e]$/.test(c)?c:'?').join('')}
function fit(g,w,h,cols,rows,scale){let nw=Math.max(1,Math.min(cols,Math.floor(w*scale))),nh=Math.max(2,Math.min(rows*2,Math.floor(h*scale/2)*2)),o=new Uint8Array(nw*nh);for(let y=0;y<nh;y++)for(let x=0;x<nw;x++)o[y*nw+x]=g[Math.min(h-1,Math.floor((y+.5)*h/nh))*w+Math.min(w-1,Math.floor((x+.5)*w/nw))];return [o,nw,nh]}
export function composeView(f,settings,width,height){
 width=Math.max(0,Math.min(240,Math.floor(width)||0));height=Math.max(0,Math.min(120,Math.floor(height)||0));
 let pal=f?.palette??['#090e14','#25303a','#52646f','#82949c','#a4d4c6','#e0eee9'];let rows=Array.from({length:height},()=>Array.from({length:width},()=>cell(' ',pal[0],pal[0]))),hits=[];
 function text(x,y,s,c=pal[4]){if(y<0||y>=height)return;for(let [i,ch]of Array.from(printable(s)).entries())if(x+i>=0&&x+i<width)rows[y][x+i]=cell(ch,c,pal[0])}
 function image(frame,x,y,maxW,maxH,scale=1){if(maxW<1||maxH<1)return;let [g,w,h]=fit(frame.g,frame.width,frame.height,maxW,maxH,scale);let r=settings.ascii?ascii(g,w,h).split('\n').map(s=>Array.from(s,c=>cell(c,frame.palette[4],frame.palette[0]))):cells(g,w,h,frame.palette);let offset=x+Math.floor((maxW-w)/2);for(let j=0;j<r.length;j++)for(let i=0;i<w;i++)if(rows[y+j]&&offset+i>=0&&offset+i<width)rows[y+j][offset+i]=r[j][i];return {x:offset,y,width:w,height:h/2}}
 if(!f||!settings.enabled||!width||!height)return {rows,hits,width,height};
 if(width<24||height<9){text(0,0,`${settings.ascii?'[AI]':'[AI]'} ${f.skin} ${f.action} L${f.level}`);hits.push({kind:'parent',x:0,y:0,width,height:1});return {rows,hits,width,height}}
 text(1,0,`${f.skin.toUpperCase()} / ${f.level}/10`,pal[5]);text(1,1,f.action+(f.confirmed?' / confirmed':''));
 let scale=settings.pixel==='Large'?1.25:settings.pixel==='XL'?1.5:1;
 let showChildren=settings.children&&f.children.length>0&&height>=22;
 let network=settings.placement==='Network',monitor=settings.placement==='Monitor';
 let footer=monitor?4:2,childH=showChildren?Math.min(network?14:11,Math.max(5,Math.floor(height*.34))):0,connector=showChildren&&network?2:0;
 let parentH=Math.max(1,height-2-footer-childH-connector);
 let rect=image(f,0,2,width,parentH,Math.min(scale,width/f.width,parentH*2/f.height));if(rect)hits.push({kind:'parent',...rect});
 let y=2+parentH;text(1,y,f.description);if(monitor){text(1,y+1,`Context: ${f.context==null?'?':Math.round(f.context*100)+'%'}  Cost: ${f.cost==null?'?':'$'+f.cost.toFixed(4)}`);text(1,y+2,`Model: ${f.model||'?'}  Checkpoint: ${f.checkpoint||'?'}`);text(1,y+3,`Progress: ${f.actualProgress==null?'?':Math.round(f.actualProgress*100)+'%'}  Agents: ${f.childCount}`)}else text(1,y+1,`${f.childCount} agents${f.pages>1?' / page '+(f.page+1)+'/'+f.pages:''}${f.operation?' / '+f.operation:''}`);
 if(showChildren){let start=y+footer+connector,n=f.children.length,slot=Math.floor(width/n);if(network){let left=Math.floor(slot/2),right=(n-1)*slot+left;for(let i=left;i<=right;i++)text(i,start-2,'-',pal[2]);text(Math.floor(width/2),start-2,'+',pal[3]);for(let i=0;i<n;i++)text(i*slot+left,start-1,'|',pal[3]);}for(let i=0;i<n;i++){let c=f.children[i],x=i*slot;let r=image(c,x,start,slot,childH-2,Math.min(1,slot/c.width,(childH-2)*2/c.height));text(x,start+childH-2,(c.id===f.selected?'* ':'')+c.role.slice(0,Math.max(0,slot-2)),c.palette[4]);text(x,start+childH-1,c.activity.slice(0,slot),c.palette[4]);if(r)hits.push({kind:'child',id:c.id,x,y:start,width:slot,height:childH})}}
 return {rows,hits,width,height};
}
export class CellDiff{constructor(){this.old=null;this.target=null}invalidate(){this.old=null;this.target=null}draw(view,sink){if(typeof sink.setCell!=='function')throw TypeError('sink.setCell required');let changed=0;if(this.target!==sink){this.old=null;this.target=sink}for(let y=0;y<view.height;y++)for(let x=0;x<view.width;x++){let c=view.rows[y][x],o=this.old?.rows[y]?.[x];if(!o||c.char!==o.char||c.fg!==o.fg||c.bg!==o.bg){sink.setCell(x,y,c.char,c.fg,c.bg);changed++}}this.old=view;if(changed)sink.requestRender?.();return changed}}
