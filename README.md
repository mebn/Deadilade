# Deadilade

Like Defilade but with zombies.

A top-down, pausable survival strategy game set in an overrun summer village. You give the orders; your survivors decide whether to follow them. Built with TypeScript and PixiJS. All art is drawn in code.

![Survivors falling back from a group of zombies](docs/screenshot.png)

```bash
npm install
npm run dev
```

## How to play

| Input | Does |
|---|---|
| Left-click, drag | Select people |
| Right-click | Walk, search a house, attack, drink, sleep, talk, save someone |
| Shift | Queue orders, or add to the selection |
| Space, 1 / 2 / 3 | Pause, game speed |
| WASD, wheel, middle-drag | Move and zoom the view |
| Q / F / X / H | Select all / find / stay put / hold fire |

Add `?seed=5` to the address to replay the same start.

## How the survivors think

There is no LLM. About three times a second each survivor lists what they could do, scores every option from their own traits, needs, fears, bonds and knowledge, and does the best one. Your order is one more option with a high score, so fear can beat it. Select one person to see what is on their mind.

- `src/sim/brain.ts`: the options and their scores. Start here to add behaviour.
- `src/sim/act.ts`: how each action is carried out.
- `src/sim/world.ts`: needs, sickness, bites, zombies, strangers, commands.
- `src/sim/map.ts`: the village, floor plans and loot placement.
- `src/render/`, `src/ui/`: drawing and interface. The simulation never imports them.

## Checks

```bash
npm test
```

With the dev server running, `npm run playtest` plays the page with a mouse and keyboard (`npx playwright install chromium` first).
