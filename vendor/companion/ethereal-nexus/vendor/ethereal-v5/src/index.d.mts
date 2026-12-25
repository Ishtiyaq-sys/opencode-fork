export type Skin='Ethereal'|'Wraith'|'Seraph'|'Vesper'|'Relic'|'Aeon';
export type Activity='Idle'|'Materialize'|'Thinking'|'Research'|'Working'|'Spawning'|'Absorbing'|'Compacting'|'Repairing'|'Scanning'|'Evolving'|'Talking'|'Sleeping'|'Success'|'Listening'|'Approval'|'Shielding'|'Switching'|'Merging'|'Error';
export type Theme='Spectral'|'Monochrome'|'Amber CRT'|'Phosphor'|'Arctic'|'Void'|'Blood Moon'|'Solar'|'Ocean'|'Sakura'|'Copper'|'Obsidian';
export type ColorMode='Task-aware'|'Fixed';
export type Pixel='Medium'|'Large'|'XL';
export type Mode='Manual'|'Activities'|'Evolution'|'Workflow';
export interface Child {skin:Skin;role:string;activity:Activity}
export interface Config {skin:Skin;action:Activity;level:number;theme:Theme;colorMode:ColorMode;pixel:Pixel;mode:Mode;speed:string;count:number;selected:string;children:Child[]}
export interface ChildFrame extends Child {id:number;g:Uint8Array;width:number;height:number;palette:string[]}
export interface Frame {skin:Skin;action:Activity;level:number;form:string;description:string;g:Uint8Array;width:number;height:number;palette:string[];operation:string;fraction:number;phase:string|null;children:ChildFrame[]}
export interface Cell {char:string;fg:string;bg:string}
export const W:number,H:number,SKINS:Skin[],BASE:Record<Skin,string>,ACTS:Activity[],DESCRIPTIONS:Record<Activity,string>,FORMS:string[],EVOLUTION_SCALES:number[],THEMES:Record<Theme,[string,string|null]>,TASKS:Record<Activity,string>,SWATCHES:string[][],DEFAULT_CHILDREN:Child[],ROLES:string[],PHASES:[string,number,Activity,Activity[]][];
export function palette(s:Skin,a:Activity,t?:Theme,c?:ColorMode):string[];
export function mix(a:string,b:string,p:number):string;
export function body(e:Skin,a:Activity,l:number,t:number):Uint8Array;
export function transform(e:Skin,a:Activity,l:number,t:number):{g:Uint8Array;operation:string;fraction:number};
export function blend(a:Uint8Array|null,b:Uint8Array,p:number):Uint8Array;
export function mini(e:Skin,a:Activity,t:number):Uint8Array;
export function painter(w?:number,h?:number):{g:Uint8Array;put(x:number,y:number,c:number):void;oval(cx:number,cy:number,rx:number,ry:number,c:number):void;line(x1:number,y1:number,x2:number,y2:number,c:number,width?:number):void;ring(cx:number,cy:number,rx:number,ry:number,c:number):void;poly(p:number[][],c:number):void};
export function hash(x:number,y:number):number;
export function smooth(x:number):number;
export function clamp(x:number,a:number,b:number):number;
export function html(g:Uint8Array,w:number,h:number,p:string[]):string;
export function ansi(g:Uint8Array,w:number,h:number,p:string[]):string;
export function ascii(g:Uint8Array,w:number,h:number):string;
export function cells(g:Uint8Array,w:number,h:number,p:string[]):Cell[][];
export function defaults():Config;
export class Studio{constructor(config?:Partial<Config>);cfg:Config;t:number;local:number;lastKey:string;previous:Uint8Array|null;latest:Uint8Array|null;transition:number;set(patch:Partial<Config>):this;reset():this;tick(dt?:number):Frame;frame():Frame;}
