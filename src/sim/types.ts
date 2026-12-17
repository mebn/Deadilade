import type { Bag, Gun, ItemId, Melee } from './items';
import type { Pt } from './map';

export type Faction = 'squad' | 'stranger' | 'hostile' | 'zombie';
export type Limb = 'left arm' | 'right arm' | 'leg' | 'torso';

interface Body {
  id: number; x: number; y: number; px: number; py: number; dir: number; hp: number; max: number;
  path: Pt[] | null; goal: Pt | null; pathT: number; stuck: number; moving: number; stride: number; swing: number; cd: number; dead: boolean; deadT: number;
}
export interface Zombie extends Body {
  kind: 'zombie'; faction: 'zombie'; speed: number; state: 'wander' | 'search' | 'chase'; target: number; interest: Pt | null; senseT: number; look: number; stagger: number;
  /** Set when this zombie used to be one of the named survivors. */
  was: Survivor | null;
}
export interface Traits { brave: number; greed: number; loyal: number; kind: number; aim: number }
export interface Bite { part: Limb; infection: number; plan: null | 'hide' | 'deny'; known: boolean }
export interface Illness { name: string; sev: number; treated: boolean }

export type ActionKind =
  | 'idle' | 'move' | 'hold' | 'flee' | 'melee' | 'shoot' | 'loot' | 'eat' | 'drink' | 'drinkAt' | 'sleep' | 'bandage' | 'pills' | 'revive' | 'share' | 'regroup'
  | 'cutArm' | 'askCut' | 'cutFriend' | 'hideBite' | 'denyBite' | 'lastStand' | 'leave' | 'greet' | 'depart';
export interface Action {
  kind: ActionKind; key: string; score: number; why: string; order: boolean;
  unit?: number; container?: number; pos?: Pt; item?: ItemId; dirty?: boolean; t: number; running: boolean; said?: boolean;
}
export type Order =
  | { kind: 'move'; pos: Pt } | { kind: 'loot'; container: number } | { kind: 'search'; building: number } | { kind: 'attack'; unit: number }
  | { kind: 'drinkAt'; pos: Pt; dirty: boolean } | { kind: 'sleep'; pos: Pt | null } | { kind: 'revive'; unit: number };

export interface Survivor extends Body {
  kind: 'survivor'; faction: Faction; name: string; look: number; traits: Traits; tags: string[]; job: string;
  food: number; water: number; rest: number; fear: number; trust: number; panic: boolean;
  bleed: number; ill: Illness | null; immune: number; bite: Bite | null; lost: { left: boolean; right: boolean }; knowsBites: boolean;
  bag: Bag; melee: Melee; gun: Gun | null; downed: number; asleep: boolean;
  orders: Order[]; holdT: number; action: Action | null; thoughts: { label: string; score: number }[]; thinkT: number;
  threats: { id: number; d: number }[]; danger: number; bonds: Record<number, number>; request: number | null;
  stopT: number; refusedT: number; say: { text: string; t: number } | null; coughT: number; fleeT: number; kills: number;
  group: number; mood: 'friendly' | 'wary' | 'hostile'; met: boolean; stayT: number; cause: string;
}
export type Unit = Survivor | Zombie;

export type Fx =
  | { type: 'shot'; x: number; y: number; x2: number; y2: number } | { type: 'blood'; x: number; y: number; n: number } | { type: 'noise'; x: number; y: number; r: number }
  | { type: 'swing'; x: number; y: number; dir: number } | { type: 'door'; x: number; y: number } | { type: 'arm'; x: number; y: number };
export interface LogLine { time: number; text: string; tone: 'info' | 'good' | 'bad' | 'grim'; at?: Pt }
