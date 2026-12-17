# Deadilade

Like Defilade but with zombies.

A top-down, pausable survival strategy game set in an overrun summer village. You give the orders; your survivors decide whether to follow them. Built with TypeScript and PixiJS. All art is drawn in code.

![Survivors defending a barricaded camp in the evening](docs/screenshot.png)

```bash
npm install
npm run dev
```

## A village that lives on its own

The clock never stops unless you pause it. People find a home, share out the night's work, cook, fish, hunt, chop wood, build, take in strangers, fall out and fall in love without being told. If everyone dies, the valley carries on and somebody else arrives.

Leave the tab open in the background and it keeps running. Close it and it catches up when you come back, for up to twelve hours, then tells you what you missed. The village is saved in your browser.

- **Day and night**, weather, hordes on the move, supply drops, a rival settlement at the sawmill.
- **Building:** walls, gates, spikes, watchtower, garden, rain barrel and more. Barricade doors and windows.
- **Everything breaks and can be mended:** doors, walls, fences, vehicles. Fell trees with an axe. Drive through a wall if you must.
- **Vehicles:** four kinds of car, a motorbike and bicycles. They are working, broken or out of fuel. Engines are loud.
- **The dead:** nearly all are slow walkers. Sprinters, screamers, crawlers, bloaters and brutes are rare.
- **People:** skills, moods, secrets, grief, friendships, and a graveyard that remembers them.
- **Daily village:** built from the date, so it is the same for everyone who plays that day. No server involved.

## How to play

| Input | Does |
|---|---|
| Left-click, drag | Select people |
| Left-click a house, vehicle, tree or pump | See its condition and what can be done with it |
| Right-click | Walk, search, attack, drink, sleep, talk, drive, chop, save someone |
| Shift | Queue orders, or add to the selection |
| Space, 1 / 2 / 3 | Pause, game speed |
| WASD, wheel, middle-drag | Move and zoom the view |
| B, R | Build, turn what you are building |
| Q / F / X / H | Select all / find / stay put / hold fire |

Add `?seed=5` to the address to replay the same start. Seeded villages are not saved.

## How the survivors think

There is no LLM. About three times a second each survivor lists what they could do, scores every option from their own traits, needs, fears, bonds and knowledge, and does the best one. Your order is one more option with a high score, so fear can beat it. Select one person to see what is on their mind.

- `src/sim/brain.ts`, `brain2.ts`: the options and their scores. Start here to add behaviour.
- `src/sim/act.ts`, `act2.ts`: how each action is carried out.
- `src/sim/camp.ts`, `solid.ts`, `vehicles.ts`: home, building and crafting; damage and repair; driving.
- `src/sim/social.ts`, `events.ts`, `fate.ts`: relationships; things that happen; decisions and renewal when nobody is playing.
- `src/sim/world.ts`: needs, sickness, bites, zombies, strangers, commands.
- `src/sim/map.ts`: the village, floor plans and loot placement.
- `src/render/`, `src/ui/`: drawing and interface. The simulation never imports them.
- `src/save.ts`: saving and loading.

## Checks

```bash
npm test
```

`DAYS=30 SEEDS=1,2,3 npx vitest run tests/long.test.ts` leaves villages alone for a month and prints how they fared.

With the dev server running, `npm run playtest` plays the page with a mouse and keyboard (`npx playwright install chromium` first).
