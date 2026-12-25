import type {Skin,Activity,Theme,ColorMode,Pixel} from './index.mjs';
export interface LiveSettings {enabled:boolean;skin:Skin;level:number;autoLevel:boolean;theme:Theme;colorMode:ColorMode;pixel:Pixel;fps:number;reducedMotion:boolean;placement:'Floating'|'Monitor'|'Network';children:boolean;childPage:number;ascii:boolean;experimental:boolean;experiment:string;idleSeconds:number}
export type Status='running'|'waiting'|'completed'|'failed'|'blocked'|'cancelled';
export interface AgentSnapshot {id:string;skin?:Skin;role?:string;activity?:Activity;status?:Status;verified?:boolean;permission?:boolean;model?:string;task?:string;progress?:number|null}
export interface Snapshot {sessionId:string;revision:number;activity?:Activity;status?:Status;verified?:boolean;permission?:boolean;operation?:{id:string;phase:'running'|'committed'|'failed';validated?:boolean};children?:AgentSnapshot[];complexity?:number;model?:string;task?:string;progress?:number|null;context?:number|null;cost?:number|null;checkpoint?:string}
export interface LiveFrame {sessionId:string;revision:number;skin:Skin;action:Activity;level:number;form:string;description:string;g:Uint8Array;width:number;height:number;palette:string[];operation:string;visualFraction:number;actualProgress:number|null;confirmed:boolean;children:(AgentSnapshot&{skin:Skin;role:string;activity:Activity;g:Uint8Array;width:number;height:number;palette:string[]})[];childCount:number;page:number;pages:number;selected:string|null;model:string;context:number|null;cost:number|null;checkpoint:string;task:string;verified:boolean}
export function defaultSettings():LiveSettings;
export function settings(input?:Partial<LiveSettings>):LiveSettings;
export function safeText(v:unknown,max?:number):string;
export function normalizeSnapshot(raw:Snapshot):Snapshot;
export class LiveCompanion {constructor(prefs?:Partial<LiveSettings>,clock?:()=>number);settings:LiveSettings;snapshot:Snapshot|null;selected:string|null;selectSession(id:string):void;ingest(raw:Snapshot):boolean;configure(patch:Partial<LiveSettings>):LiveSettings|undefined;selectChild(id:string):boolean;frame(now?:number):LiveFrame|null;needsTick(now?:number):boolean;dispose():void}
