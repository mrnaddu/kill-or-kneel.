# Kill or Kneel

Anyone can walk in. One walks out.

Physics-driven ring fights in the browser, against swordsmen, a wolf, a bear or a tiger. Built with TypeScript, three.js and Rapier.

![The home page: Aldric in plate armour, waiting behind the gate](docs/home.jpg)

## What's in it

- **Fighters:** Recruit, Aldric and Templar, from a padded coat to full plate
- **Weapons:** longsword, mace and spear, and you can take a fallen enemy's weapon
- **Opponents:** swordsmen one at a time, two men at once, a wolf, a bear or a tiger
- **Grounds:** Village, Snowfield, Torchlight and Colosseum
- **Hits that matter:** cuts show where they land, and a hurt arm or leg changes how a fighter moves

## Run it

Needs Node.js 20.19 or newer, or 22.12 or newer.

```
npm install
npm run dev
```

Then open the address it prints.

## Controls

| Key | What it does |
| --- | --- |
| Mouse | swing |
| Right-click | thrust, or stab down at a fallen enemy |
| W A S D | move |
| Shift | sprint |
| Space | jump |
| C | crouch, hold to sit |
| E | take a fallen weapon |
| V | change view |
| R | restart |
| Esc | pause |

## Put it online

Everything runs in the player's browser, so there is no server to set up. `npm run build` makes a `dist` folder of plain files that any static host can serve, from any address.

## How the code is laid out

| Folder | What's in it |
| --- | --- |
| `src/game` | the rules: rounds, hits, opponents' decisions, who can fight |
| `src/fighter` | people: body, movement, clothes, faces, weapons |
| `src/beasts` | the wolf, bear and tiger |
| `src/arena` | the ring, the crowd and the maps |
| `src/render` | the picture: light, effects, particles, graphics quality |
| `src/audio` | every sound, made in code |
| `src/ui` | the home page, health bars, mouse and keys |
| `src/core` | small helpers the rest share |

To add a fighter, add an entry to `FIGHTERS` in `src/game/roster.ts` and a picture at `public/menu/fighter-<id>.webp`. The home page picks it up by itself.

## Credits

Knight model by Quaternius (CC0), https://quaternius.itch.io/lowpoly-animated-knight
