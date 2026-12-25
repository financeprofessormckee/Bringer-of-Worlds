# Bringer of Worlds

An idle strategy game for the browser. You build a civilization with a fixed number of commands,
then leave it to run.

**Play it:** https://financeprofessormckee.github.io/Bringer-of-Worlds/

Each building or research project costs one command. When the commands are gone, the game measures
what your economy produces with its stockpiles empty. That sustainable output is your legacy. You
spend legacy on permanent upgrades, then start the next civilization with them. You never click to
collect resources.

| Stage | Commands | What you do |
|---|---|---|
| Settlement | 30 | Farms, mines and solar arrays feed smelters, factories and laboratories |
| Planet | 20 | Build districts across seven regions, share power between them and sign a Union |
| Solar system | 15 | Ship freight between seven worlds that move on their orbits |
| Interstellar | 18 | Chart a star cluster, send founding voyages and build megastructures |

## How to play

1. Open the link on a computer or a phone.
2. Start with farms, mines and solar arrays, then connect the buildings that use what they make.
3. Close the tab whenever you like. The game credits the time away when you come back.

On a phone, use your browser's "Add to Home Screen" to open the game from its own icon. On an
iPhone, the home screen copy may keep its own save, so export from Safari first and import it there.

To play offline, choose **Code** and **Download ZIP** in this repository. Extract the archive
and open `index.html` in your browser. Keep the `soundtrack/` folder beside `index.html` for
the music. Your offline copy keeps its own save.

## Your save

The game saves in your browser as you play. Clearing your browser's site data erases the save, and
Safari can clear it after a week without a visit. Open **Save & settings** and choose
**Export save** to keep a copy as a file.

To move to another browser or device, export the save in the old one and import the file in the new
one. Saves from the Android version work the same way.

## Privacy

The game has no accounts, ads or analytics, and it sends nothing from your browser. GitHub hosts
the page and receives the usual visitor information, such as your IP address. See the
[privacy policy](https://financeprofessormckee.github.io/App-Privacy/bringer-of-worlds/).

## What is in this repository

The game runs from `index.html`. The repository also includes the `soundtrack/` folder,
the game icon, a share image, the web app manifest and the `tests/` folder.

## Tests

The tests in `tests/` check saves, imports and time away in all four stages. They need
a current version of [Node.js](https://nodejs.org/) and nothing else:

```
node tests/save-tests.cjs
```

They open the real `index.html` and use its buttons, notices and save files. A check marked
"todo" is a known bug with an open issue.

## Playing, modding and sharing

Bringer of Worlds is free to play. You can modify your copy and share free, unofficial
mods, patches and tools separately from the game. You can also monetize reviews, guides,
streams and gameplay videos with the music on.

Please ask before selling mods, rehosting or redistributing the game, or using its art
or recordings separately. [Read the full permissions](LICENSE.md).

## Credits

- The 16 orchestral tracks combine new music with arrangements drawn from the 1921 edition
  of Gustav Holst's *The Planets*. The recordings use MuseScore Studio and [MuseSounds](https://sounds.musescore.org/).
- IBM Plex Sans Condensed and IBM Plex Mono are copyright IBM Corp. The fonts use the
  [SIL Open Font License 1.1](OFL.txt).
