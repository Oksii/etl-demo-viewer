# ETL demo viewer

ET: Legacy's own client, built for the browser, playing ETLTV recordings (`.tv_84`, those of
ETPro too) and players' own demos (`.dm_84`). It comes with a player to put in a page, and
without one for those who make their own controls.
It is a fork of ET: Legacy 2.86.2 with the WebAssembly port of
[etjs](https://github.com/patryk-hd/etlegacy); what it adds is in this folder,
`src/client/cl_viewer.c`, and the seeking in `src/server/sv_cl_demo.c`. GPLv3 like the rest.

## Build

```sh
git submodule update --init --depth 1 libs
docker build -f viewer/Dockerfile -t etl-demo-viewer .
```

`.github/workflows/viewer.yml` does the same on every push to `main` and pushes
`ghcr.io/oksii/etl-demo-viewer`, tagged `latest` and `sha-<commit>`. Pull requests are built too, but not pushed. The image holds only the
static files. `index.html` and `page.js`, a plain page to try it with, are in local builds
only (`pack.py` without a version). Serve each build from a folder of its own, for browsers to keep.

The player's interface is in `ui/`. `pack.py` takes it from `ui/dist`, so without Docker it has to
be built first: `npm ci && npm run build` in `ui/`.

## The player

```js
import { mountPlayer } from './player.js';

const player = mountPlayer(element, {
	playlist: [{ recording: '/demo.tv_84', map: 'supply' }],
	back: { href: '/matches/1', label: 'Back to the match' },
});
```

It fills the element, which needs a height, and does the rest: the licence, the loading screen, the
controls, the keys, full screen and phones. `player.js` loads its styles, the viewer and the engine from
its own folder. It asks the page for nothing and calls no API: what it shows is in the options.

| Option | |
| --- | --- |
| `playlist` | the match's recordings in order, one for each map. With several there is a list of them in the bar, and at the end of one the next starts after ten seconds, unless the visitor cancels. One may be `{ label, load }`, `load` giving a promise of the recording: it is called when its turn comes, for a URL that would run out |
| `more` | `true` while the match goes on and more maps will come. At the end of the last one the player waits for the next. See Live matches |
| `start` | `{ item, time, slot }`: where to begin, `item` counted from 0, `time` in ms from the start of the recording. Without one, a little before the first round, or at the latest moment of a recording that is `live` |
| `config`, `hud`, `binds`, `paksUrl`, `mapsUrl`, `onLog` | as for the viewer below |
| | With neither `config` nor `hud`, a recording is shown as gibhub.gg's broadcasts are, by `ui/src/broadcast.cfg` and `broadcast-hud.dat`. Pass `config: ''` for the game's own look. A player's own demo has the game's |
| `settings` | more lines of config, for the visitor's mouse for example. They leave the look as it is |
| `huds`, `pickedHud` | for a player's own demo: the names of the HUDs in `hud` to choose from, and the one to begin with |
| `own` | `{ config, hud, huds, pickedHud }`, for recordings: the visitor's own config and HUD file, the names of its HUDs and the one to begin with. They go over the look above, and the visitor can turn each off in the bar |
| `back` | `{ href, label }`, the link in the corner |
| `renderPreview(element, ms, wide)` | fills the card over the timeline for that moment. The element is the same every time. `wide` is for a phone, which has little height |
| `onChange({ item, time, slot })` | every five seconds, and with every other player and map. The slot is `null` in the free camera |
| `onReady(viewer)` | the viewer itself, once it plays |
| `onPictureInPicture()` | with it there is a button for that beside full screen's, not on phones. The page moves the player. However small it makes it, a mouse keeps the bar for a mouse, with fewer controls the less room there is |

| Recording | |
| --- | --- |
| `recording`, `live`, `map`, `teams` | as for the viewer below |
| `label` | what the list of maps calls it, `map` if not given |
| `image` | a picture for behind the loading screen |
| `bytes` | its size, for the loading screen to tell the game's own files from it |
| `rounds` | `[{ number, startMs, endMs }]`, marked on the timeline |
| `events` | `[{ ms, team, kind }]`, marked there too. `kind` is `kill` or `objective`. `team` is 0 for the first of `teams`, 1 for the second, whichever side they play, or `null` |
| `playerNames` | names in place of those in the game, by slot: `{ 3: '^1Red^7Name' }` |

All times are ms from the start of the recording.

`player.update(item, { rounds, events, playerNames })` gives what was not known at first, or has
changed. `player.setPlaylist(playlist, more)` gives the match's maps as they are now, those there were in
the same places; what plays goes on. `player.unmount()` takes the player away. The engine starts once in a page: load the page
again for another playlist. The next recording is downloaded in the last two minutes of the one
before. A player's own demo is played alone, not in a list.

The colours are CSS variables, set on the element or anything around it: `--etlp-accent`,
`--etlp-accent-text`, `--etlp-surface`, `--etlp-surface-hover`, `--etlp-line`, `--etlp-track`,
`--etlp-round`, `--etlp-text`, `--etlp-text-soft`, `--etlp-text-faint`, `--etlp-team-first`,
`--etlp-team-second` and `--etlp-objective`. The font is the page's. Every class of the player's
starts with `etlp`.

The volume, the picture rate, the HUD, whether to use one's own config and HUD, and the accepted licence are kept in localStorage, under
`demo-viewer-`. The licences of what is bundled in `player.js` are in `player-licences.txt`.

## Live matches

A recording that is still being written plays too, with `live: true`: from its latest moment, fifteen seconds
behind the end of the file, and on as it grows. A Live button leads back there.

The player asks for what is new every two seconds, with a range request (`Range: bytes=<what it has>-`).
Any server that answers those will do, and nothing else has to be said:

| Answer | |
| --- | --- |
| 200 to the first request, without a range | all there is so far |
| 206 | what is new. It may end anywhere, in the middle of a message too |
| 416 | nothing new yet |
| 404, 410 | it is gone, and so over. What was downloaded plays to its end |
| anything else, or none | asked again. The picture waits, for as long as it takes |

It is over at the recording's own end mark, two int32 of -1. A server whose recorder went away without one
has to add it. To show a match later than it is played, hold the bytes back on the server.

For a match of several maps give `more: true`, and `setPlaylist` with each new one:

```js
player.setPlaylist([{ recording: '/live/1.tv_84', live: true }, { recording: '/live/2.tv_84', live: true }], true);
```

Who watched the last map to its end goes on with the new one by itself; who is elsewhere stays there.
Without `more` the player says at the end that the match is over.

`BASE=<url of the player's folder> node viewer/live.mjs <recording> ...` feeds recordings from disk like that, on a
page to try it with.

## The viewer alone

```js
import { createViewer, LICENSE_URL } from './viewer.js';

const viewer = await createViewer({ canvas, recording: '/demo.tv_84', map: 'supply', licenseAccepted: true });
```

| Option | |
| --- | --- |
| `canvas` | sized by CSS; the picture follows its size |
| `recording` | URL, or a `File`. Its name ends in `.tv_84` or `.dm_84`. A player's demo has to be of ET: Legacy, and shows that player and no other: `follow`, whatever the slot, goes back from the free camera |
| `live` | `true` for an ETLTV recording that is still being written: see Live matches |
| `map` | its name, the recording's own if not given. The pak comes from `mapsUrl` by the name the recording gives it (`et_brewdog` is in `et_brewdog_b7.pk3`), or by the map's if it gives none |
| `licenseAccepted` | `true` once the visitor accepted id's licence (`LICENSE_URL`). Nothing is downloaded before |
| `config` | text of a config, run before the renderer starts |
| `hud` | text of a `hud_v<version>.dat`. `cg_shoutcasterHud` in the config picks one from it, `cg_altHud` for a player's demo |
| `binds` | the visitor's own, `[[key, command]]` as `bind` has them. Heeded: moving, `+sprint`, `+activate` (the free camera), `+scores`, `toggleconsole`, `freecam`, `messagemode` (and 2 and 3), `pausedemo`, `rewind` and `fastforward` with seconds, `timescale` with a number. A key without one keeps what it does below |
| `teams` | the match's two: `[{ name, score, slots }]`, `slots` being their players' in the recording. The HUD shows them on the side they play; without, it says Axis and Allies |
| `volume` | 0 to 1, 0.5 if not given |
| `paused` | start paused |
| `paksUrl`, `mapsUrl` | folders of the game's paks and of the maps, `dl.etl.lol` if not given. The server has to answer range requests and allow the page's origin |
| `onMap(map)` | the map's name, before its download |
| `onLoading(stage, loaded, total)` | for a loading screen. `stage` is `download`, with bytes (the total grows as sizes become known), then `map` while the map loads. Over once `state().active`. A jump loads the map again: show it from `seek` until `active` |
| `onError(error)` | playback stopped for good |
| `onChat()` | the chat key was pressed: T, or what has `messagemode`. There is nobody to chat with, so it is the page's to use |
| `phone` | `true` to take less memory, with smaller textures and no more pixels than 1080p has |
| `onLog(line)` | the game's console output |

It rejects with a `ViewerError`, whose `reason` is `license`, `webgl`, `browser` (too old), `recording`,
`format` (no recording or demo of the game), `mod` (a player's demo of another mod), `map`, `files` or `engine`.

| Viewer | |
| --- | --- |
| `state()` | `{ active, time, length, slot, wanted, paused, ended, live, waiting, speed, console, origin, angles, scores, wallhack }`. Times are ms from the start of the recording. `live` while it is still being written, and `waiting` when it ran out: it goes on once ten seconds more are there. `slot` is the player in view, -1 in the free camera; `wanted` the one asked for; `origin` is where the view is, in map units, `angles` its pitch and yaw. Not `active` while loading or jumping. Cheap enough for every frame |
| `players()` | `[{ slot, team, name }]`, names with their colour codes |
| `play()`, `pause()` | |
| `seek(ms)` | kept within the recording. The player in view and the pause stay |
| `prepare({ recording, live, map, teams }, onProgress)` | downloads another ETLTV recording while this one plays, and gives a promise of a function that plays it in its place. Call that once, and follow somebody again. `onProgress` is as `onLoading` |
| `setSpeed(speed)` | 0.1 to 16 |
| `setMaxFps(fps)` | at most so many pictures a second, 0 for as many as the screen shows |
| `setVolume(volume)` | 0 to 1 |
| `setHud(name)` | for a player's demo: one of the `hud` file's, or `0` for the game's. The page's to keep |
| `setLook({ config, hud })` | another config and HUD file in place of those it began with. The map loads again, as for a jump |
| `follow(slot)` | |
| `freeCamera()` | from where the view is. Call it from a click or key: it takes the mouse, until Esc |
| `toggleCamera()` | the free camera, and back to the player followed before |
| `followNext(step)`, `followNearest()` | the next player in the HUD's order, or with -1 the one before; the one closest to the free camera. Both skip the gibbed and those in limbo, not the wounded |
| `fly(forward, right, up)` | for a touch screen: moves the free camera until told otherwise, each -1 to 1 |
| `turn(right, down)` | turns the free camera, in degrees |
| `toggleScores()`, `toggleWallhack()` | as Tab and X do |
| `toggleConsole()` | the game's console |
| `close()` | stops the picture and the sound. Load the page again to start anew |

The page owns mouse and keyboard. The engine takes them only:

- in the free camera: WASD or arrows, Space, C, Shift, and the mouse until Esc. It flies while the
  match is paused too, and as fast in slow motion
- in the console, opened by `` ` ``, by the keys in `cl_consoleKeys` and by whatever is bound to
  `toggleconsole`
- the keys of the game's own demo viewer, unless a control on the page has the focus: the wheel
  over the picture and the number pad (4, 6, 8, 2, 5) for the speed, Enter for the view from
  outside with the arrows to turn and move it, Tab for the scores, F1 to F12 for the player the HUD
  numbers so, a click on the picture for the next player not gibbed or in limbo (in the free camera, the nearest), F or Enter on
  the number pad for the free camera and back. A click that gives the window the focus does only that
- X for players through walls and back (`r_wallhack`), and T, which only calls `onChat`

What someone changes or types in the console is kept in localStorage: their own settings, on top
of `config`, and the history that the up arrow brings back. The volume is the page's to keep.

## Game files

`pak0.pk3` (228 MB) is read in 256 KB blocks with range requests. `maps/<map>.json` lists the
blocks a map needs, `maps/common.json` those of a map without a list; blocks missing from it are
read when the engine asks, which holds the picture. To make a list, play the map through with
several players and take `viewer.debug.pak0.used()`. Everything but the recording is kept in
IndexedDB. The game's paks are served as they were released, never changed or repacked: the licence
asks for that.

## Filler

Some maps use textures, models and sounds that are only in another map's pak. Players had those
maps too, the viewer loads the map's own. So `filler/filler.py <folder> <config>` makes one pak of
just what is missing, `filler/filler.pk3`, and a list of the maps that need it, `filler/index.json`.
The viewer loads it for those maps, below everything else. It has files from maps' paks and none of
the game's; `filler.txt` in it says which pak each is from.

`filler/config.yml` says what it is made from: `base_url`, where the paks are; `maps`, those to
check and to take from; and `rewrites`, for what a map asks for by a wrong name. The image is built
with it. For another, give the build `--build-arg FILLER_CONFIG=<file or URL>`, or the workflow a
repository variable `FILLER_CONFIG`; an empty build argument leaves the pak out. The build
downloads only the parts of the paks it reads. Without Docker it needs PyYAML.

## Command maps

`levelshots.py <pk3> <folder>` splits a pak of command maps (`levelshots/<map>_cc.tga`) into one
per map, which the viewer loads over the map's own. The image takes them from
[legacy-configs](https://github.com/Oksii/legacy-configs).

## Check

`BROWSER=chrome|firefox node viewer/check.mjs` clicks through the test page, and
`viewer/check-player.mjs` plays players' demos on it: `recording=<url>` for each.
`viewer/check-ui.mjs` mounts the player in a page with styles of its own, and on a phone.
`viewer/check-live.mjs recording=<path> next=<path>` plays recordings that are still being written.
