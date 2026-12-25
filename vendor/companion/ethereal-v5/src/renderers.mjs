// Both output adapters consume exactly the same shade-index grid.
export function html(g,w,h,pal){
 let out='';
 for(let y=0;y<h;y+=2){let style='',chunk='';function flush(){if(chunk){out+="<span style='"+style+"'>"+chunk+'</span>';chunk=''}}
 for(let x=0;x<w;x++){let a=g[y*w+x]||0,b=g[(y+1)*w+x]||0,st='color:'+pal[a]+';background:'+pal[b];if(st!==style){flush();style=st}chunk+=a||b?'▀':' '}
 flush();out+='\n'}return out;
}
export function rgb(c){return [1,3,5].map(i=>parseInt(c.slice(i,i+2),16)).join(';')}
export function cells(g,w,h,pal){let rows=[];for(let y=0;y<h;y+=2){let row=[];for(let x=0;x<w;x++){let a=g[y*w+x]||0,b=g[(y+1)*w+x]||0;row.push({char:a||b?'▀':' ',fg:pal[a],bg:pal[b]})}rows.push(row)}return rows}
export function ansi(g,w,h,pal){return cells(g,w,h,pal).map(row=>{let old='',s='';for(let c of row){let st=`\x1b[38;2;${rgb(c.fg)};48;2;${rgb(c.bg)}m`;if(st!==old){s+=st;old=st}s+=c.char}return s+'\x1b[0m'}).join('\n')}
export function ascii(g,w,h){return Array.from({length:h/2},(_,y)=>Array.from({length:w},(_,x)=>' .:+#@'[Math.max(g[y*2*w+x]||0,g[(y*2+1)*w+x]||0)]).join('')).join('\n')}
