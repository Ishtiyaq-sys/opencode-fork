// Canonical V5 procedural renderer. Geometry, timing, shade indices and formulas
// transcribed from the approved chat laboratory. No DOM or terminal dependencies.
import {W,H} from './entities.mjs';
import {EVOLUTION_SCALES} from './evolution.mjs';
export {W,H};
export const hash=(x,y)=>{let a=Math.sin(x*127.1+y*311.7)*43758.5453;return a-Math.floor(a)};
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const smooth=v=>{v=clamp(v,0,1);return v*v*(3-2*v)};
export function painter(w=W,h=H){
 let g=new Uint8Array(w*h);
 function put(x,y,c){x=Math.round(x+w/2);y=Math.round(y+h/2);if(x>=0&&x<w&&y>=0&&y<h)g[y*w+x]=c}
 function oval(cx,cy,rx,ry,c){if(rx<=0||ry<=0)return;for(let y=Math.floor(cy-ry);y<=cy+ry;y++)for(let x=Math.floor(cx-rx);x<=cx+rx;x++)if(((x-cx)/rx)**2+((y-cy)/ry)**2<=1)put(x,y,c)}
 function line(a,b,c,d,col,width=1){let n=Math.max(1,Math.ceil(Math.hypot(c-a,d-b)*1.5));for(let i=0;i<=n;i++){let x=a+(c-a)*i/n,y=b+(d-b)*i/n;for(let u=0;u<width;u++)for(let v=0;v<width;v++)put(x+u,y+v,col)}}
 function ring(cx,cy,rx,ry,c){for(let i=0;i<100;i++){let a=i*Math.PI*2/100;put(cx+Math.cos(a)*rx,cy+Math.sin(a)*ry,c)}}
 function poly(p,c){for(let y=-h/2;y<h/2;y++)for(let x=-w/2;x<w/2;x++){let inside=false;for(let i=0,j=p.length-1;i<p.length;j=i++){let a=p[i],b=p[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside}if(inside)put(x,y,c)}}
 return {g,put,oval,line,ring,poly};
}
export function body(e,a,L,time){
const P=painter(),{g,put,oval,line,ring,poly}=P;
let size=EVOLUTION_SCALES[L-1],bob=Math.round(Math.sin(time*1.9)*.7),cy=-3+bob,wing=Math.sin(time*2.2)*1.7;
if(a==='Sleeping'){size*=.52;cy=3}
if(L===1){oval(0,0,2.2,2.7,3);oval(0,-1,1.2,1.3,4);put(0,0,5);put(0,5,2);return g}
let rx=(e==='Wraith'?7.4:e==='Aeon'?8.0:7.3)*size,ry=(e==='Wraith'?9.0:8.1)*size;
const big=a!=='Sleeping';
if(big&&L>=7){
ring(0,cy+1,L>=9?17:13,L>=9?14:12,1);
for(let k=0;k<(L>=9?6:4);k++){let q=time*.35+k*Math.PI*2/(L>=9?6:4);oval(Math.cos(q)*(L>=9?17:13),cy+Math.sin(q)*12,1,1,3)}
}
if(e==='Wraith'&&L>=3&&big){
for(let d of [-1,1]){
let reach=8+Math.min(9,L-3)*1.1;
poly([[0,cy-8],[d*rx,cy-5],[d*reach,cy+6+wing],[d*(reach-1),cy+12],[d*(reach-5),cy+8],[d*4,cy+14],[0,cy+7]],2);
poly([[d*4,cy-2],[d*(reach-1),cy+8],[d*5,cy+5]],1);
line(d*rx,cy-5,d*reach,cy+6+wing,3);
if(L>=8)line(d*8,cy+3,d*18,cy-5+wing,3,2);
}}
if(e==='Seraph'&&L>=3&&big){
for(let d of [-1,1]){
let reach=Math.min(17,8+L);
poly([[d*3,cy-2],[d*reach,cy-11-wing],[d*(reach-1),cy],[d*10,cy+6],[d*4,cy+8]],2);
poly([[d*6,cy-2],[d*(reach-1),cy-8-wing],[d*12,cy+1],[d*8,cy+3]],3);
for(let j=0;j<Math.min(4,Math.floor(L/2));j++)line(d*(7+j),cy+2+j,d*(reach-j),cy-6+j*3-wing,4);
if(L>=8){poly([[d*4,cy+4],[d*16,cy+7+wing],[d*11,cy+13],[d*5,cy+9]],3);line(d*7,cy+5,d*15,cy+8+wing,4)}
}
ring(0,cy-10,Math.min(10,4+L*.5),L>=8?2:1,4);
if(L>=9)ring(0,cy-13,6,1.2,3);
}
if(big&&L>=4&&e!=='Wraith'&&e!=='Seraph'){
for(let d of [-1,1]){
let reach=Math.min(17,7+L);
line(d*rx*.8,cy+2,d*(reach-3),cy+6,2,2);
line(d*(reach-3),cy+6,d*reach,cy+9+wing,3);
oval(d*reach,cy+9+wing,L>=8?2:1,1.2,4);
if(L>=6){line(d*rx,cy-4,d*(reach-1),cy-9-wing,3);oval(d*(reach-1),cy-9-wing,1.5,1.5,4)}
}}
if(L>=9&&big){
for(let d of [-1,1]){
if(e==='Relic'){poly([[d*6,cy-5],[d*15,cy-11],[d*11,cy],[d*6,cy+3]],3)}
else if(e==='Vesper'){ring(d*11,cy+1,4,7,3)}
else if(e==='Aeon'){ring(d*10,cy,5,10,2);put(d*15,cy,5)}
else if(e==='Ethereal'){line(d*7,cy-6,d*11,cy-13,3,2);oval(d*11,cy-13,2,2,4)}
}}
if(e==='Aeon'&&L>=5&&big){ring(0,cy,11+L*.4,9+L*.35,2);ring(0,cy,12+L*.4,10+L*.35,3)}
if(a==='Research'){for(let d of [-1,1]){line(d*rx,cy-4,d*12,cy-9,3,2);line(d*12,cy-9,d*16,cy-12+wing,4);oval(d*16,cy-12+wing,2.4,2.4,3);oval(d*16,cy-12+wing,1,1,5);line(d*rx,cy+3,d*15,cy+5-wing,3);oval(d*15,cy+5-wing,1.6,1.6,4)}}
if(a==='Thinking'){ring(0,cy,14,11,2);ring(0,cy,17,14,1);for(let k=0;k<6;k++){let q=time+k*Math.PI/3;oval(Math.cos(q)*14,cy+Math.sin(q)*11,1,1,4)}}
for(let y=-18;y<18;y++)for(let x=-19;x<19;x++){
let X=x/size,Y=(y-cy)/size,q=(x/rx)**2+((y-cy)/ry)**2,c=0;
if(q<=1)c=q>.80?3:4;
if(q<=1&&x>rx*.42)c=2;
if(q>.78&&q<=1&&y<cy-3)c=4;
if(e==='Vesper'){if(((X-3.2)/6.8)**2+((Y+.8)/6.5)**2<1)c=0;if(q<=1&&X<-3)c=3}
else if(e==='Aeon'){if(q<.60)c=0;if(q<.19)c=3;if(q<.065)c=5}
else {let cavity=(X/5.15)**2+((Y+.7)/4.8)**2;if(cavity<=1)c=1;if(cavity<.78)c=0}
if(a==='Repairing'&&x>1&&y<cy+2&&y>cy-8&&hash(x,y)>.23+smooth((time%4)/3)*.77)c=0;
if(a==='Error'&&x>2&&hash(x,y)>.63)c=0;
if(c)put(x,y,c);
}
if(e!=='Aeon'){
let eye=Math.max(1,Math.round(3*size)),ey=cy-1,blink=a==='Sleeping'||a==='Idle'&&time%5>4.72;
for(let d of [-1,1]){
if(blink)line(d*eye-1,ey,d*eye+1,ey,3);
else{let r=a==='Approval'?1.5:Math.max(.8,size*1.3);oval(d*eye,ey,r,r,4);put(d*eye,ey,5)}
}
if(e==='Relic'&&L>=3){put(0,cy+2,1);for(let j=-3;j<=3;j+=2){line(j,cy+ry-1,j,cy+ry+2,3);put(j,cy+ry+1,1)}}
}
if(['Ethereal','Vesper','Wraith'].includes(e)){
let len=Math.min(9,3+L);
for(let i=0;i<len;i++){let x=Math.sin(time*2+i*.55)*i*.68;oval(x,cy+ry+i,Math.max(.6,3*size-i*.29),1,i<3?3:2)}
}
if(a==='Working'){
for(let d of [-1,1]){line(d*6,cy+3,d*12,cy+7,3,2);line(d*12,cy+7,d*8,12+Math.round(Math.sin(time*8+d)),4)}
for(let y=10;y<=15;y++)for(let x=-7;x<=7;x++)put(x,y,y===10||y===15||Math.abs(x)===7?3:1);
line(-4,11,-2,13,5);line(-2,13,-4,14,5);if(time%1<.5)line(1,14,4,14,5);
}
if(a==='Spawning'||a==='Merging'||L>=6&&a==='Thinking'){
let q=smooth((time%3)/2),r=a==='Merging'?16-12*q:5+11*q;
for(let d of [-1,1]){let x=d*r,y=cy+7+q*3;oval(x,y,2.7,3,3);oval(x,y,1.7,1.8,1);put(x-1,y,5);put(x+1,y,5)}
if(L>=6){oval(0,14,2,2,3);put(0,14,5)}
}
if(a==='Absorbing'){
for(let k=0;k<18;k++){let q=k*2.39996+time*.4,r=3+((k*2.7-time*6+500)%14);oval(Math.cos(q)*r,cy+Math.sin(q)*r*.8,1,1,3+k%2)}
}
if(a==='Repairing'||a==='Success'||a==='Evolving'||a==='Error'){
let n=a==='Evolving'?32:16;
for(let i=0;i<n;i++){let q=i*2.39996+time*.4,r=8+((i*1.8+time*3)%8);let x=Math.cos(q)*r,y=cy+Math.sin(q)*r;if(a!=='Repairing'||x>0)put(x,y,2+i%3)}
}
if(a==='Scanning'){ring(0,cy,13,11,2);let y=cy-9+Math.floor(time*7%19);for(let x=-15;x<=15;x++)if(x%3!==0)put(x,y,4)}
if(a==='Talking'||a==='Listening'){for(let x=-10;x<=10;x++)put(x,14+Math.round(Math.sin(x*.7+time*7)*2*Math.sin(time*2)**2),a==='Talking'?4:3)}
if(a==='Approval'){line(0,-16,3,-16,4);line(3,-16,3,-13,4);line(3,-13,0,-11,4);put(0,-8,4)}
if(a==='Shielding'){ring(0,cy,16,14,4);ring(0,cy,17,15,2)}
if(a==='Switching'){for(let y=-12;y<12;y+=4){let x=Math.round(Math.sin(time*5+y)*4);line(-15+x,y,15+x,y,2)}}
if(L===10&&big){oval(0,-16,2,1,4);put(0,-16,5);oval(0,15,1.5,1.5,4)}
return g;
}
export function transform(e,a,L,time){
let operation='',fraction=0;
if(a==='Compacting'){
let p=(time%6)/6,s=p<.45?1-.79*smooth(p/.45):p<.68?.21:.21+.79*smooth((p-.68)/.32);
let original=body(e,'Idle',L,time*.4),P=painter(),{put,oval,ring,line}=P;
for(let y=0;y<H;y++)for(let x=0;x<W;x++){let c=original[y*W+x];if(c){let xx=x-W/2,yy=y-H/2;put(xx*s,yy*s-1,c)}}
let strength=1-s;
for(let i=0;i<24;i++){let ang=i*2.39996+time*.25,r=(4+hash(i,7)*14)*(1-p*.35);if(p<.45||p>.68){r*=p<.45?1-smooth(p/.45)*.76: .3+smooth((p-.68)/.32)*.8;put(Math.cos(ang)*r,Math.sin(ang)*r,2+i%3)}}
if(strength>.6){oval(0,-1,2.3,2.8,3);oval(0,-1,1.3,1.6,5);ring(0,-1,4,4,2)}
if(p<.45){for(let d of [-1,1]){let x=d*(17-11*smooth(p/.45));line(x,-4,x,4,3);line(x,-4,x-d*2,-4,3);line(x,4,x-d*2,4,3)}}
operation=p<.45?'CONTRACTING':p<.68?'MEMORY CORE':'RECONSTRUCTING';
fraction=p<.45?smooth(p/.45):p<.68?1:1-smooth((p-.68)/.32);
return {g:P.g,operation,fraction};
}
if(a==='Materialize'){
let p=(time%4)/4,q=smooth(p/.7),original=body(e,'Idle',L,time),P=painter();
for(let y=0;y<H;y++)for(let x=0;x<W;x++){let c=original[y*W+x];if(!c)continue;let h=hash(x,y),r=(1-q)*10,ang=h*Math.PI*2;P.put(x-W/2+Math.cos(ang)*r,y-H/2+Math.sin(ang)*r,c)}
return {g:P.g,operation:'MATERIALIZING',fraction:q};
}
if(a==='Repairing')return {g:body(e,a,L,time),operation:'REGENERATING',fraction:smooth((time%4)/3)};
if(a==='Evolving'){
let p=(time%4)/4,q=Math.sin(p*Math.PI),original=body(e,a,L,time),P=painter();
for(let y=0;y<H;y++)for(let x=0;x<W;x++){let c=original[y*W+x];if(c){let h=hash(x,y);P.put(x-W/2+Math.cos(h*6.28)*q*3,y-H/2+Math.sin(h*6.28)*q*3,c)}}
return {g:P.g,operation:p<.5?'DISASSEMBLING':'RECONSTRUCTING',fraction:p};
}
return {g:body(e,a,L,time),operation:'',fraction:0};
}
export function blend(a,b,p){if(!a||p>=1)return b;let out=new Uint8Array(W*H),q=Math.sin(p*Math.PI),src=p<.5?a:b;for(let i=0;i<src.length;i++){let c=src[i];if(!c)continue;let x=i%W,y=Math.floor(i/W),h=hash(x,y),ang=h*6.28;let xx=Math.round(x+Math.cos(ang)*q*3),yy=Math.round(y+Math.sin(ang)*q*3);if(xx>=0&&xx<W&&yy>=0&&yy<H)out[yy*W+xx]=c}return out}
