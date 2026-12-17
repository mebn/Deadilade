import type { Bag, Gun, ItemId, Melee, RecipeId, SkillId } from './items';
import type { Container, Pt } from './map';

export type Faction = 'squad' | 'stranger' | 'hostile' | 'camp' | 'zombie';
export type ZType = 'walker' | 'sprinter' | 'screamer' | 'crawler' | 'bloater' | 'brute';
export type Role = 'free' | 'watch' | 'cook' | 'build' | 'rest';
export type Figure = 'man' | 'woman' | 'kid';
export type Limb = 'left arm' | 'right arm' | 'leg' | 'torso';

interface Body {
  id: number; x: number; y: number; px: number; py: number; dir: number; hp: number; max: number;
  path: Pt[] | null; goal: Pt | null; pathT: number; stuck: number; moving: number; stride: number; swing: number; cd: number; dead: boolean; deadT: number;
}
export interface Zombie extends Body {
  kind: 'zombie'; faction: 'zombie'; speed: number; state: 'wander' | 'search' | 'chase'; target: number; interest: Pt | null; senseT: number; look: number; stagger: number; figure: Figure; type: ZType; herd: number; screamT: number; heldT: number;
  /** Set when this zombie used to be one of the named survivors. */
  was: Survivor | null;
}
export interface Traits { brave: number; greed: number; loyal: number; kind: number; aim: number }
export interface Bite { part: Limb; infection: number; plan: null | 'hide' | 'deny'; known: boolean }
export interface Illness { name: string; sev: number; treated: boolean }

export type ActionKind =
  | 'idle' | 'move' | 'hold' | 'flee' | 'melee' | 'shoot' | 'loot' | 'eat' | 'drink' | 'drinkAt' | 'sleep' | 'bandage' | 'pills' | 'revive' | 'share' | 'regroup'
  | 'goHome' | 'watch' | 'cook' | 'board' | 'construct' | 'craft' | 'mourn' | 'sulk' | 'console' | 'bury' | 'place' | 'throw' | 'ring' | 'carAlarm' | 'fish' | 'hunt' | 'harvest' | 'douse' | 'saveDog' | 'feedDog' | 'patrol' | 'stow' | 'fetch' | 'sit' | 'steal' | 'raid' | 'enter' | 'pump' | 'refuel' | 'siphon' | 'fixCar' | 'splint' | 'chop' | 'repair' | 'plan'
  | 'cutArm' | 'askCut' | 'cutFriend' | 'hideBite' | 'denyBite' | 'lastStand' | 'leave' | 'greet' | 'depart';
export interface Action {
  kind: ActionKind; key: string; score: number; why: string; order: boolean;
  unit?: number; container?: number; pos?: Pt; item?: ItemId; target?: number; recipe?: RecipeId; dirty?: boolean; t: number; running: boolean; said?: boolean;
}
export type Order =
  | { kind: 'move'; pos: Pt } | { kind: 'loot'; container: number } | { kind: 'search'; building: number } | { kind: 'attack'; unit: number }
  | { kind: 'drinkAt'; pos: Pt; dirty: boolean } | { kind: 'sleep'; pos: Pt | null } | { kind: 'revive'; unit: number }
  | { kind: 'board'; building: number } | { kind: 'craft'; recipe: RecipeId } | { kind: 'place' | 'throw'; item: ItemId; pos: Pt } | { kind: 'ring' } | { kind: 'carAlarm'; container: number } | { kind: 'fish'; pos: Pt } | { kind: 'hunt'; target: number }
  | { kind: 'feedDog' } | { kind: 'cook' } | { kind: 'stow' } | { kind: 'enter' | 'refuel' | 'siphon' | 'fixCar'; target: number } | { kind: 'pump'; target: number } | { kind: 'construct'; target: number } | { kind: 'chop'; target: number } | { kind: 'repair'; building: number; at?: Pt } | { kind: 'harvest'; target: number };

export interface Survivor extends Body {
  kind: 'survivor'; faction: Faction; name: string; look: number; traits: Traits; tags: string[]; job: string;
  food: number; water: number; rest: number; fear: number; trust: number; panic: boolean;
  bleed: number; ill: Illness | null; immune: number; bite: Bite | null; lost: { left: boolean; right: boolean }; knowsBites: boolean;
  bag: Bag; melee: Melee; gun: Gun | null; downed: number; asleep: boolean;
  orders: Order[]; holdT: number; action: Action | null; thoughts: { label: string; score: number }[]; thinkT: number;
  threats: { id: number; d: number }[]; danger: number; bonds: Record<number, number>; request: number | null;
  stopT: number; refusedT: number; say: { text: string; t: number } | null; coughT: number; fleeT: number; kills: number;
  group: number; mood: 'friendly' | 'wary' | 'hostile'; met: boolean; stayT: number; cause: string;
  figure: Figure; morale: number; grief: number; skills: Record<SkillId, number>; role: Role; secret: 'thief' | 'ill' | 'past' | null; exposed: boolean; backstory: string[]; told: number; diary: string[];
  partner: number | null; revenge: number | null; leg: { t: number; splint: boolean } | null; hook: boolean; child: boolean; noddedOff: boolean; /** A job for the night chosen by the player. */ fixedRole: Role | null; mourn: { x: number; y: number; t: number; name: string } | null;
  thefts: number; sulkT: number; vehicle: number | null; post: Pt | null; spellT: number; sleptT: number;
}
export type VehicleKind = 'hatchback' | 'estate' | 'pickup' | 'van' | 'motorbike' | 'bicycle';
export interface Vehicle { id: number; kind: VehicleKind; broken: boolean; name: string; look: number; x: number; y: number; px: number; py: number; dir: number; speed: number; fuel: number; tank: number; hp: number; seats: number; riders: number[]; goal: Pt | null; path: Pt[] | null; leave: boolean; pump: number | null; ram: Pt | null; noiseT: number; camp: boolean }
export type BuildId = 'wall' | 'gate' | 'spikes' | 'tower' | 'campfire' | 'workbench' | 'collector' | 'garden' | 'bed' | 'crate';
export interface Struct { id: number; kind: BuildId | 'trap'; x: number; y: number; rot: number; built: boolean; progress: number; door: number; container: number; t: number; amount: number; gone: boolean }
export interface Animal { id: number; species: 'deer' | 'hare' | 'dog'; x: number; y: number; px: number; py: number; dir: number; hp: number; moving: number; stride: number; goal: Pt | null; path: Pt[] | null; t: number; dead: boolean; tame: boolean; downed: number; barkT: number; name: string }
export interface Weather { kind: 'clear' | 'rain' | 'fog' | 'heat'; t: number }
export interface Herd { id: number; x: number; y: number; path: Pt[]; size: number }
export interface Sounder { x: number; y: number; t: number; delay: number; r: number; kind: 'alarm' | 'bell' | 'car'; beat: number }
export interface Marker { x: number; y: number; label: string; t: number }
export interface Choice2 { label: string; tone?: 'main' | 'bad'; run: () => string | void }
/** A decision the player may take before the group does. It never stops the clock. Anything in the simulation may raise one. */
export interface Prompt { title: string; text: string; unit?: number; choices: Choice2[]; /** Seconds until the group settles it without the player. */ t?: number; auto?: () => number; /** Opened by the player, so it just closes. */ own?: boolean }
export interface Camp { name: string; leader: string; building: number; relation: number; met: boolean; robbed: number; dealDay: number; deals: { give: ItemId; gn: number; get: ItemId; n: number }[]; raidDay: number; stores: Container[] }
export type Unit = Survivor | Zombie;

export type Fx =
  | { type: 'shot'; gun?: Gun; miss?: boolean; x: number; y: number; x2: number; y2: number } | { type: 'blood'; dir?: number; height?: number; x: number; y: number; n: number } | { type: 'noise'; x: number; y: number; r: number }
  | { type: 'swing'; x: number; y: number; dir: number } | { type: 'door'; x: number; y: number } | { type: 'arm'; x: number; y: number } | { type: 'gas'; x: number; y: number } | { type: 'boom'; x: number; y: number } | { type: 'dust'; x: number; y: number } | { type: 'fell'; solid: number } | { type: 'debris'; x: number; y: number; wood: boolean };
export interface LogLine { time: number; text: string; tone: 'info' | 'good' | 'bad' | 'grim'; at?: Pt }
