import { FOODS } from './items';
import { foodInStash, store, stashed, unstash } from './camp';
import { kindly } from './fate';
import { DAY, dist, type World } from './world';
import type { Rng } from './rng';
import type { Survivor } from './types';

const clamp = (v: number, a = 0, b = 100) => Math.max(a, Math.min(b, v));
/** Some people simply click. The same pair always gets the same answer, from -1 to 1. */
export const chemistry = (a: Survivor, b: Survivor) => { const x = Math.min(a.id, b.id), y = Math.max(a.id, b.id); return (((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) % 200) / 100 - 1; };
export const bond = (a: Survivor, b: Survivor, n: number) => { a.bonds[b.id] = clamp((a.bonds[b.id] ?? 0) + n, -100); b.bonds[a.id] = clamp((b.bonds[a.id] ?? 0) + n, -100); };

export function backstory(r: Rng, s: { job: string; child: boolean; name: string }): string[] {
  if (s.child) return [r.pick(['Can name every bird by its song.', 'Has a smooth stone from the beach and won\'t say why.', 'Wants to be a train driver.']), r.pick(['Was hiding in a tree house for two days.', 'Was at summer camp when it started.', 'Got separated from an aunt at the ferry.'])];
  return [
    r.pick([`Was a ${s.job} for eleven years and hated every Monday of it.`, `Became a ${s.job} because of a bet.`, `Still introduces themselves as a ${s.job}, as if it were a Tuesday.`, `Was about to quit being a ${s.job} the week it began.`]),
    r.pick(['Grew up on an island with more sheep than people.', 'Has a brother somewhere up north.', 'Moved here in the spring for some peace and quiet.', 'Was supposed to get married in August.', 'Has not spoken to their father in six years.', 'Came to the village for the midsummer dance.']),
    r.pick(['Left someone behind on the first day. Thinks about it every night.', 'Plays the accordion, badly, and misses it.', 'Keeps a shopping list in their pocket from before.', 'Locked a door they should have opened.', 'Can\'t sleep without a window open.', 'Once won a prize for a very large pumpkin.', 'Is afraid of the dark, and has told no one.']),
  ];
}
const TALKS: ((a: Survivor, b: Survivor, fact: string) => [string, string, string])[] = [
  (_a, b, f) => [`${b.name}, what did you do before all this?`, f.replace(/^Was /, 'I was ').replace(/themselves/g, 'myself').replace(/their /g, 'my ').replace(/^Has /, 'I have ').replace(/^Became /, 'I became ').replace(/^Can /, 'I can ').replace(/^Can't /, 'I can\'t ').replace(/^Is /, 'I\'m ').replace(/^(Grew|Moved|Came|Keeps?|Left|Locked|Once|Plays?|Still|Wants|Got)/, (m) => 'I ' + ({ Keeps: 'keep', Plays: 'play', Wants: 'want' } as Record<string, string>)[m] || 'I ' + m.toLowerCase()).replace(/ introduces /, ' introduce ').replace(/Thinks/, 'I think').replace(/misses/, 'miss').replace(/won't say/, 'won\'t say').replace(/ has told/, ' have told'), 'I\'m glad you\'re here.'],
];
const SMALL = [['Listen. Crickets.', 'I\'d forgotten there were nights like this.'], ['If this ends, what will you eat first?', 'Pizza. No question.'], ['Do you think anyone is coming?', 'I think we\'re the ones who are coming.'], ['You snore, you know.', 'I do not. That was the dog.'], ['We should plant something.', 'Potatoes. Always potatoes.']];

export function socialTick(w: World, dt: number) {
  const squad = w.squad, adults = w.adults;
  for (const s of squad) {
    s.grief = Math.max(0, s.grief - 0.07 * dt); if (s.mourn && (s.mourn.t -= dt) <= 0) s.mourn = null; s.sulkT -= dt; if (s.asleep) s.sleptT += dt;
    const cosy = w.night && w.nearLight(s), love = s.partner !== null && !!w.survivor(s.partner) && dist(w.survivor(s.partner)!, s) < 12;
    const goal = 60 - (s.food < 25 ? 22 : 0) - (s.water < 25 ? 18 : 0) - (s.rest < 20 ? 15 : 0) - (s.ill ? 12 : 0) - (s.leg ? 6 : 0) - s.grief * 0.4 + (cosy ? 12 : 0) + (love ? 12 : 0) + (w.dog?.tame ? 7 : 0) + (squad.some((o) => o.child) ? 5 : 0) - (w.weather.kind === 'heat' ? 5 : 0) + (w.home !== null ? 6 : 0);
    s.morale = clamp(s.morale + Math.sign(goal - s.morale) * 0.07 * dt);
    if (s.morale < 10 && s.sulkT < -90 && !s.threats.length && !s.child && w.rng.chance(dt * 0.02)) { s.sulkT = 45; w.say(s, w.rng.pick(['I can\'t do this any more.', 'What\'s the point?', 'Just... leave me here a minute.']), 5); w.note(`${s.name} has sat down and won't move.`, 'bad', s); }
    // Night terrors wake the house, and worse.
    if (s.asleep && (s.grief > 35 || s.morale < 25) && w.night && w.rng.chance(dt * 0.0016)) { w.say(s, 'NO! Let go! LET GO!', 3); s.asleep = false; s.action = null; w.noise(s.x, s.y, 20); w.note(`${s.name} woke up screaming.`, 'bad', s); w.nights.push(`${s.name} had night terrors.`); }
    if (s.secret === 'ill' && !s.child && (s.spellT -= dt) <= 0) spell(w, s);
  }
  if (w.tickN % 80 === 0) pairs(w, adults);
  if (w.tickN % 900 === 450 && w.night && !squad.some((s) => s.threats.length)) talk(w, squad);
  if ((w.voteT -= dt) <= 0 && adults.length >= 3 && w.leader === null && adults.reduce((n, s) => n + s.trust, 0) / adults.length < 36) vote(w, adults);
  if (w.leader !== null && w.voteT <= 0) { w.voteT = DAY; const l = w.survivor(w.leader); if (!l || l.faction !== 'squad' || adults.reduce((n, s) => n + s.trust, 0) / adults.length > 45) { w.leader = null; w.note('The group is listening to you again.', 'good'); } }
}

function pairs(w: World, p: Survivor[]) {
  for (let i = 0; i < p.length; i++) for (let k = i + 1; k < p.length; k++) {
    const a = p[i], b = p[k]; if (a.downed || b.downed || dist(a, b) > 7 || a.threats.length || b.threats.length) continue;
    const c = chemistry(a, b), was = a.bonds[b.id] ?? 0; bond(a, b, (c + 0.25) * 0.45); const now = a.bonds[b.id];
    if (was < 60 && now >= 60) { w.note(`${a.name} and ${b.name} have become good friends.`, 'good', a); w.tell(a, `became good friends with ${b.name}`); w.tell(b, `became good friends with ${a.name}`); }
    if (now > 78 && c > 0.3 && a.partner === null && b.partner === null && w.rng.chance(0.03)) { a.partner = b.id; b.partner = a.id; a.morale = clamp(a.morale + 20); b.morale = clamp(b.morale + 20); w.say(a, '...'); w.say(b, '♥'); w.note(`${a.name} and ${b.name} are together now.`, 'good', a); w.tell(a, `fell in love with ${b.name}`); w.tell(b, `fell in love with ${a.name}`); }
    if (was > -35 && now <= -35) w.note(`${a.name} and ${b.name} can't stand each other.`, 'bad', a);
    if (now < -35 && !a.asleep && !b.asleep && w.rng.chance(0.02)) {
      w.say(a, w.rng.pick(['You always do this!', 'Say that again. Go on.', 'This is your fault.'])); w.say(b, w.rng.pick(['Oh, grow up.', 'Don\'t touch me.', 'At least I do something!'])); bond(a, b, -5); a.morale -= 4; b.morale -= 4; w.noise(a.x, a.y, 10);
      if (now < -70 && Math.max(a.traits.brave, b.traits.brave) > 0.55) { a.swing = b.swing = 0.3; w.hurt(a, 5, null); w.hurt(b, 5, null); w.note(`${a.name} and ${b.name} came to blows.`, 'bad', a); }
    }
  }
}
function talk(w: World, squad: Survivor[]) {
  const here = squad.filter((s) => !s.asleep && !s.downed && s.action?.kind !== 'watch' && w.nearLight(s)); if (here.length < 2) return;
  const a = w.rng.pick(here), b = w.rng.pick(here.filter((o) => o !== a && dist(o, a) < 9)); if (!b) return; bond(a, b, 6); a.morale = clamp(a.morale + 4); b.morale = clamp(b.morale + 4);
  if (b.told < b.backstory.length && w.rng.chance(0.65)) { const t = w.rng.pick(TALKS)(a, b, b.backstory[b.told]); w.say(a, t[0], 5); w.say(b, t[1], 8); b.told++; w.note(`By the fire, ${b.name} told ${a.name} something about their life.`, 'good', b); }
  else { const t = w.rng.pick(SMALL); w.say(a, t[0], 5); w.say(b, t[1], 7); }
}

// ---------- loss ----------
export function onDeath(w: World, s: Survivor) {
  for (const o of w.survivors) {
    if (o === s || o.dead || o.faction !== s.faction) continue; const b = o.bonds[s.id] ?? 0, love = o.partner === s.id;
    o.grief = clamp(o.grief + Math.max(5, b) * 0.6 + (love ? 45 : 0)); o.morale = clamp(o.morale - 8 - Math.max(0, b) * 0.15 - (love ? 25 : 0)); if (love) { o.partner = null; w.tell(o, `lost ${s.name}, the love of their life`); } else if (b > 40) w.tell(o, `lost their friend ${s.name}`);
    if ((b > 40 || love) && dist(o, s) < 30) o.mourn = { x: s.x, y: s.y, t: love ? 70 : 35, name: s.name };
    if (s.revenge !== null && (b > 30 || love) && w.survivor(s.revenge)) { o.revenge = s.revenge; w.note(`${o.name} swears to make ${w.survivor(s.revenge)!.name} pay.`, 'grim', o); }
  }
  if (w.leader === s.id) w.leader = null;
}

// ---------- secrets ----------
function spell(w: World, s: Survivor) {
  s.spellT = DAY * w.rng.range(0.9, 1.6); const med = s.bag.pills > 0 || stashed(w, 'pills') > 0;
  if (med) { if (s.bag.pills) s.bag.pills--; else unstash(w, 'pills', 1); if (!s.exposed && w.rng.chance(0.35)) { s.exposed = true; w.note(`${s.name} has been taking pills in secret. They have a weak heart.`, 'bad', s); } return; }
  s.hp -= 15; s.rest = Math.min(s.rest, 25); s.action = null; w.say(s, 'My chest... I need... pills...', 5); if (!s.exposed) { s.exposed = true; w.note(`${s.name} collapsed. They have had a weak heart all along and told no one.`, 'bad', s); w.alert(s, `${s.name} has been hiding an illness`); } w.makeIll(s, 'heart trouble');
}
/** Called when a thief has their hands in the supplies. */
export function steal(w: World, s: Survivor) {
  let n = 0; for (const i of FOODS) while (n < 2 && unstash(w, i, 1)) { n++; s.food = clamp(s.food + 12); } s.thefts++; if (!n) return; w.nights.push(`${n} food ${n > 1 ? 'are' : 'is'} missing from the supplies.`);
  const eye = w.adults.find((o) => o !== s && !o.asleep && !o.downed && w.sees(o, s, 12)), caught = !!eye || s.thefts >= 3; if (!caught) return; s.exposed = true; s.secret = null;
  w.ask({ title: `${s.name} is the thief`, text: eye ? `${eye.name} caught ${s.name} with both hands in the food. "I was hungry," ${s.name} says. "You'd all have done it."` : `You find a small pile of wrappers under ${s.name}'s jacket. Somebody has been eating at night.`, unit: s.id, choices: [
    { label: 'Forgive them', tone: 'main', run: () => { s.trust = clamp(s.trust + 25); s.traits.loyal = Math.min(1, s.traits.loyal + 0.3); for (const o of w.adults) if (o !== s && o.traits.kind < 0.45) { o.trust = clamp(o.trust - 8); bond(o, s, -15); } return `${s.name} can't look at you, but nods.`; } },
    { label: 'Halve their rations', run: () => { s.trust = clamp(s.trust - 12); s.food = Math.min(s.food, 45); store(w, 'can', 1); for (const o of w.adults) if (o !== s) o.trust = clamp(o.trust + 4); return 'The others think that was fair.'; } },
    { label: 'Send them away', tone: 'bad', run: () => { s.faction = 'stranger'; s.met = true; s.stayT = 0; s.group = -s.id; s.orders = []; s.action = null; for (const o of w.adults) { if (o.traits.kind > 0.55) o.trust = clamp(o.trust - 12); if (o.partner === s.id) { o.partner = null; o.trust = clamp(o.trust - 40); } } w.note(`${s.name} was sent away.`, 'grim', s); return `${s.name} leaves without a word.`; } }], auto: () => kindly(w, 0.5) ? 0 : s.trust < 30 ? 2 : 1 });
}
/** Somebody in the group may already know this stranger. Positive means they vouch for them. */
export function pastWith(w: World, g: Survivor): number {
  const s = w.adults.find((o) => o.secret === 'past' && dist(o, g) < 25); if (!s) return 0; s.secret = null; s.exposed = true; const good = chemistry(s, g) > -0.2;
  if (good) { bond(s, g, 55); w.say(s, `${g.name}?! You're alive!`, 5); w.note(`${s.name} and ${g.name} knew each other before all this.`, 'good', s); w.tell(s, `found an old friend, ${g.name}`); return 1; }
  bond(s, g, -60); w.say(s, `You. After what you did?`, 5); w.note(`${s.name} knows ${g.name}, and not as a friend.`, 'bad', s); return -0.4;
}

// ---------- who is in charge ----------
function vote(w: World, adults: Survivor[]) {
  w.voteT = DAY; const c = [...adults].sort((a, b) => b.traits.brave * 60 - b.trust - (a.traits.brave * 60 - a.trust))[0]; if (c.trust > 45) return;
  const run = (boost: number) => { let you = 0, them = 0; for (const s of adults) if (s !== c && s.trust + boost > 34 + (s.bonds[c.id] ?? 0) * 0.35) you++; else them++; return you >= them ? (c.trust = clamp(c.trust + 10), `${you} to ${them}. They stay with you, for now.`) : (w.leader = c.id, w.note(`The group voted. ${c.name} is in charge.`, 'grim', c), w.tell(c, 'took over as leader'), `${them} to ${you}. ${c.name} leads now. People will be slower to follow your orders until you win them back.`); };
  w.ask({ title: `${c.name} has had enough`, text: `"People keep getting hurt, and it's always your plan." ${c.name} looks around at the others. "I say we vote."`, unit: c.id, choices: [
    { label: 'Let them vote', tone: 'main', run: () => run(6) },
    { label: 'Open the supplies, then vote', run: () => { if (foodInStash(w) < adults.length) return run(0); for (const s of adults) for (const i of FOODS) if (unstash(w, i, 1)) { s.food = clamp(s.food + 30); s.morale = clamp(s.morale + 8); s.trust = clamp(s.trust + 8); break; } return run(10); } },
    { label: 'Refuse', tone: 'bad', run: () => { for (const s of adults) s.trust = clamp(s.trust - 6); bond(c, adults.find((s) => s !== c)!, 5); return 'Nobody says anything. That is worse.'; } }] });
}
