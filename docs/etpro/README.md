# ETPro demos in the viewer

ETTV recordings (`.tv_84`) of matches on ETPro 3.2.6 servers hold game data that uses the numbers of the original game (ET 2.60). ET: Legacy renumbered most of them, so its client misreads that data or stops on it ("Unknown event", "Bad animation number", "Client/Server game mismatch").

The viewer plays a recording with a TV server of its own inside the page: the engine reads the recording, `tvgame` relays it, and the client next to it draws what it gets (`viewer/README.md`). `tvgame` is where the translation sits: it converts everything from the original game's meaning to ET: Legacy's on its way through. It turns itself on for any recording whose `gamename` is not `legacy`; those of ET: Legacy pass untouched.

It has files of its own, and is called from a few places in the others ([Files](#files)). For a recording of ET: Legacy each of those calls returns at once.

Players' own demos (`.dm_84`) of ETPro are not translated: they are played without a server, so without `tvgame`.

## What is translated

All of it is in `src/tvgame/tvg_etpro.c`.

| Data | Where it comes from | What happens |
|---|---|---|
| Entity states | the engine writes each demo entity into `g_entities[]` when it parses a snapshot | Translated once per snapshot at the start of each frame. A marker in the untransmitted `r.eventTime` stops an entity being translated twice |
| Player states | `trap_TVG_GetPlayerstate`, fresh every frame | Translated with each fetch |
| Configstrings | the demo's gamestate, and `cs` commands later | Swept at init, and rewritten when the `cs` command arrives, before the engine sends them |
| Server commands | `TVG_MasterServerCommand` (the raw line) | Rewritten or dropped before they're relayed or cached |

**Value domains.**
- **Events:** each number is translated together with its parameter: items, sound indices (+`GAMESOUND_MAX`), means of death, and the footstep variants.
- **Rebuilt events:**
  - bullet impacts become `EV_BULLET`, using the shooter's weapon;
  - the gib and mortar layouts are fixed;
  - obituaries are moved back into the standard fields. ETPro puts the victim in `time`, the attacker in `time2` and the means of death in `eFlags`, and leaves the usual fields 0.
- **Player state `teamNum`:** set from `PERS_TEAM`. Vanilla stores the player class there, and ET: Legacy reads it as the team.
- **Other domains:** entity types, weapons (and the weapons bitmask and ammo slots), stats, powerups (array and bitmask), cursor hints, flag bits, item models, and player animations. ET: Legacy has its own `human_base.anim`: 209 animations against vanilla's 232.

**Configstrings:**
- **Fixed:** `CS_GAME_VERSION` ("ET Pro").
- **Renamed keys:** objectives, spawn points, map winner and charge times.
- **Player info:** the weapons, the latched secondary, and the disguise client number.
- **Rebuilt:** the end-game awards (see below).
- **ETPro clashes:** its entries at CS 2, 42 and 43 are rewritten.
- **Characters:** any character file the server can't load is blanked.

**Commands:**
- **Rewritten:**
  - ETPro chat (`c`/`tc`) becomes `chat`.
  - `vchat` gets ET: Legacy's argument layout.
  - `wbstats` is rewritten, because ET: Legacy's parser reads out of bounds on ETPro's version.
  - `gstats` (player stats) is rewritten in ET: Legacy's layout, and kept per player.
  - The end-of-round stats table (`sc` lines) is sent to viewers as it arrives. The stock tvgame only caches it, expecting ET: Legacy's `sc <count>` header, which vanilla doesn't send.
- **Dropped:** ETPro's encoded `*` bitstreams and formats ET: Legacy can't read.

**Built from the player states,** because ETPro only sends these encoded or a demo can't be asked for them:
- **Scoreboard:** `sc0`/`sc1`.
- **Team info:** `tinfo`, every second.
- **End-of-match replies:** `impt`/`impkd`/`imwa`/`imws`:
  - kills, deaths (also per weapon), self and team kills, from the obituaries;
  - time on each team and time alive, counted as ET: Legacy does (only while playing);
  - accuracy, headshots, gibs, damage, XP and per-weapon shots/hits, from ETPro's latest `gstats` for each player.
- **Stats windows:** `+stats` and `weaponstats` combine both: kills and deaths are current, and the rest comes from the latest `gstats`. A demo can't answer the tvgame's request for fresh stats, so ours are served instead.
- **Awards:** all 22 of ET: Legacy's, with values, following its rules (`g_stats.c` `G_BuildEndgameStats`). For the 14 awards ETPro also has, ETPro's winner (or "none") stands, since it had the complete stats.

ETPro sends `gstats` when someone asked for them during recording. Every active player gets several per round, but the latest can be minutes old, and early in a round a player may have none yet (accuracy and damage then show empty). Stats reset when a match starts playing.

**Not translated (shown empty or approximate):**
- **Not in the demo:** kill assists, team gibs, skill rating and the debrief's hit regions (shown as 0 or no award).
- **Team scores:** scoreboard team totals are the sum of the players' XP.

`tvg_etproStrict 1` checks what comes out against everything known to crash or misbehave ET: Legacy's client, and logs `etpro: STRICT ...` for what fails.

Unmapped values are counted and logged once a minute as `etpro: untranslated <domain> <value> <name> xN`. With `tvg_etproDebug 1`, entities with bad trajectories and dropped commands are logged too.

## Jumps

Much of the above is counted while the recording plays, and no message in it says it again: kills and deaths come from the obituaries, time played from the player states. A jump reads the messages up to its target without playing them, from the nearest of the points it saved on the way (`src/server/sv_cl_demo.c`, one a minute). So that the numbers are right afterwards:

- **Skipped snapshots are counted.** The engine shows each to `tvgame` (`GAME_ETPRO_SKIPFRAME`) with the events in it as they are in the recording. `ETPro_SkipFrame` takes from them only what is counted. Demo commands arrive as always.
- **Saved points have the counts of their moment.** The engine asks for them with each point it saves (`GAME_ETPRO_SAVESTATE`), and hands them back when a jump starts there (`GAME_ETPRO_LOADSTATE`). It keeps them apart from the points, in `src/server/sv_cl_etpro.c`.
- **A `map_restart` counts from where it is in the recording.** The engine only carries it out after the jump, which would start the stats over at that moment.

To check it, play a match to its end with `tvg_etproDebug 1`, then again with jumps: the `etpro-debug: tally` lines at the end of each round have the same kills, deaths, stats and awards. Time played can differ by a second a round: ETPro leaves a gap of a second in the recording when a match starts, which counts when it is played through, but not in a jump.

## Files

| File | |
|---|---|
| `src/tvgame/tvg_etpro.c`, `tvg_etpro.h` | the translation, and what the rest calls |
| `src/tvgame/tvg_etpro_tables.h` | generated by `tools/etpro/gen_tables.py`: original to ET: Legacy numbers matched by enum name, from the original's GPL source and ET: Legacy's headers |
| `src/tvgame/tvg_etpro_anims.h` | generated by `tools/etpro/gen_anims.py` from `tools/etpro/anim-map.json`. ET: Legacy's side holds for 2.86.2's `human_base.anim` only |
| `src/server/sv_cl_etpro.c`, `sv_cl_etpro.h` | the engine's part, for jumps |

Every call from ET: Legacy's own files (search for `ETPro_`):

| File | |
|---|---|
| `src/tvgame/tvg_main.c` | `ETPro_Init` and `ETPro_Shutdown` with the map, `ETPro_GetPlayerstate` for `trap_TVG_GetPlayerstate`, `ETPro_RunFrame` before the frame, `ETPro_Main` for the three exports |
| `src/tvgame/tvg_cmds.c` | `ETPro_ServerCommand` for the recording's commands, `ETPro_SendScore` for the scoreboard |
| `src/server/sv_cl_demo.c` | `SV_CL_ETPro_SavePoint` and `SV_CL_ETPro_LoadPoint` with the saved points |
| `src/server/sv_cl_main.c` | `SV_CL_ETPro_SkipFrame` for each snapshot that a jump passes over |

## Upgrading ET: Legacy

1. Merge the new release. The calls above may need moving; the files of its own cannot conflict.
2. Generate `tvg_etpro_tables.h` anew. A value that was renamed or removed fails to compile instead of being mapped wrongly.
3. Check `tools/etpro/anim-map.json` against the new `animations/human_base.anim`, and what the translation writes against the new client's parsers (`cg_servercmds.c`, `cg_event.c`, `cg_players.c`).
4. Play recordings of several maps to their end with `tvg_etproStrict 1` and look for `etpro: STRICT` and `etpro: untranslated` in the console.
