import type {Skin,Activity} from './index.mjs';
export const EXPERIMENTS:string[];
export function experimentalFrame(skin:Skin,name:string,level:number,t:number):Uint8Array;
export function enhancedChild(skin:Skin,activity:Activity,role:string,t:number):Uint8Array;
