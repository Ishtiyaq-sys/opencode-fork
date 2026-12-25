import type {LiveFrame,LiveSettings} from './live.mjs';import type {Cell} from './index.mjs';
export interface Sink {setCell(x:number,y:number,char:string,fg:string,bg:string):void;requestRender?():void}
export interface Hit {kind:'parent'|'child';id?:string;x:number;y:number;width:number;height:number}
export interface View {rows:Cell[][];hits:Hit[];width:number;height:number}
export function composeView(f:LiveFrame|null,s:LiveSettings,width:number,height:number):View;
export class CellDiff {invalidate():void;draw(view:View,sink:Sink):number}
