import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import broadcastHud from './broadcast-hud.dat';
import broadcastConfig from './broadcast.cfg';
import { useClock } from './clock.ts';
import type { Entry, Item, ItemChanges, PlayerOptions, Round, TimelineEvent } from './options.ts';
import { PlayerList, PlayersButton } from './players.tsx';
import { Select } from './select.tsx';
import { SettingsButton } from './settings.tsx';
import { Shell } from './shell.tsx';
import { Cover } from './stage.tsx';
import { Timeline } from './timeline.tsx';
import { UpNext } from './up-next.tsx';
import { useLayout } from './use-layout.ts';
import { beginning, labelOf, loadEntry, usePlaylist } from './use-playlist.ts';
import { useLook } from './look.tsx';
import { useViewer } from './use-viewer.ts';
import { type Look, STYLES_URL } from './viewer.ts';

/** How often the page hears where playback is. */
const TELL_EVERY_MS = 5_000;

const HUD_KEY = 'demo-viewer-hud';
/** The game's own HUD, by the number cg_altHud has for it. */
const GAME_HUD = '0';

/** Fills the element with the player. The game starts once in a page: load it again for another playlist. */
export function mountPlayer(element: HTMLElement, options: PlayerOptions) {
	const root = createRoot(element);
	const changes = new Map<number, ItemChanges>();
	let now = options;
	const render = () => root.render(<Player options={now} changes={new Map(changes)} />);
	render();
	return {
		/** What was not known yet of an item of the playlist, or is different now. */
		update: (item: number, change: ItemChanges) => {
			changes.set(item, { ...changes.get(item), ...change });
			render();
		},
		/**
		 * The match's maps as they are now, those there were in the same places, and
		 * whether more will come. What plays goes on.
		 */
		setPlaylist: (playlist: Entry[], more = false) => {
			now = { ...now, playlist, more };
			render();
		},
		unmount: () => root.unmount(),
	};
}

function Player({ options, changes }: { options: PlayerOptions; changes: ReadonlyMap<number, ItemChanges> }) {
	const index = options.start?.item ?? 0;
	const [entry] = useState(options.playlist[index]);
	const [first, setFirst] = useState(() => ('load' in entry ? null : entry));
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if (!('load' in entry)) return;
		loadEntry(entry).then(setFirst, (error: unknown) => {
			console.error(error);
			setFailed(true);
		});
	}, [entry]);
	return (
		<>
			<link rel="stylesheet" href={STYLES_URL} precedence="default" />
			{first ? (
				<Playing first={{ index, item: first }} changes={changes} options={options} />
			) : (
				<div className="etlp">
					<Cover>{failed ? 'The recording could not be found.' : 'Loading'}</Cover>
				</div>
			)}
		</>
	);
}

const NO_ROUNDS: Round[] = [];
const NO_EVENTS: TimelineEvent[] = [];

function Playing({
	first,
	changes,
	options,
}: {
	first: { index: number; item: Item };
	changes: ReadonlyMap<number, ItemChanges>;
	options: PlayerOptions;
}) {
	const huds = options.huds ?? [];
	const [hud, setHud] = useState(() => {
		const kept = localStorage.getItem(HUD_KEY);
		return kept !== null && (kept === GAME_HUD || huds.includes(kept)) ? kept : (options.pickedHud ?? GAME_HUD);
	});
	// A player's own demo shows nobody else.
	const several = !isPlayersDemo(first.item.recording);
	const { config = '', hud: hudFile = '' }: PlayerOptions | Look =
		several && options.config === undefined && options.hud === undefined
			? { config: broadcastConfig, hud: broadcastHud }
			: options;
	const own = several ? options.own : undefined;
	const { look, ...looks } = useLook({ config, hud: hudFile }, own);
	const settled = (lines: string) =>
		[lines, options.settings, huds.length > 0 && `set cg_altHud "${hud}"`].filter(Boolean).join('\n');
	const viewer = useViewer({
		recording: first.item.recording,
		live: first.item.live,
		map: first.item.map,
		config: settled(look.config),
		hud: look.hud,
		binds: options.binds ?? [],
		teams: first.item.teams ?? [],
		paksUrl: options.paksUrl,
		mapsUrl: options.mapsUrl,
		onLog: options.onLog,
		onReady: options.onReady,
		movable: Boolean(options.onPictureInPicture),
		start: {
			atMs:
				options.start?.time ??
				(first.item.live ? Infinity : beginning({ ...first.item, ...changes.get(first.index) })),
			slot: options.start?.slot ?? null,
		},
	});
	const { clock, playback, shown } = viewer;
	const { followed } = playback;
	const layout = useLayout(Boolean(options.onPictureInPicture));
	const { playlist, more = false } = options;
	const { index, go, goNext, live, upNext, cancel, waiting, over, ...playing } = usePlaylist(
		playlist,
		more,
		first,
		changes,
		viewer,
	);
	const item = { ...playing.item, ...changes.get(index) };
	const { rounds = NO_ROUNDS, events = NO_EVENTS, playerNames } = item;

	const time = useClock(clock, TELL_EVERY_MS);
	const { onChange } = options;
	useEffect(() => {
		if (shown) onChange?.({ item: index, time, slot: followed });
	}, [shown, index, time, followed, onChange]);

	const players = useMemo(
		() => viewer.players.map((p) => ({ ...p, name: playerNames?.[p.slot] ?? p.name })),
		[viewer.players, playerNames],
	);
	const list = { players, followed, onFollow: viewer.follow };

	return (
		<Shell
			viewer={viewer}
			image={item.image}
			recordingBytes={item.bytes ?? 0}
			back={options.back}
			live={live}
			onPictureInPicture={options.onPictureInPicture}
			players={several ? <PlayersButton {...list} keys={layout === 'desk'} /> : undefined}
			playerList={several ? <PlayerList {...list} /> : undefined}
			settings={
				<SettingsButton
					speed={playback.speed}
					onSpeed={viewer.setSpeed}
					hasConfig={own?.config !== undefined}
					huds={looks.huds}
					choice={looks.choice}
					onChoose={(choice) => {
						const next = looks.choose(choice);
						viewer.setLook({ ...next, config: settled(next.config) });
					}}
				/>
			}
			choices={
				<>
					{playlist.length > 1 ? (
						<Select
							label="Map"
							value={String(index)}
							onChange={(value) => go(Number(value))}
							options={playlist.map((entry, i) => ({ value: String(i), label: labelOf(entry, i) }))}
						/>
					) : null}
					{huds.length > 0 ? (
						<Select
							label="HUD"
							value={hud}
							onChange={(name) => {
								setHud(name);
								viewer.setHud(name);
								localStorage.setItem(HUD_KEY, name);
							}}
							options={[
								...huds.map((name) => ({ value: name, label: name })),
								{ value: GAME_HUD, label: "The game's HUD" },
							]}
						/>
					) : null}
				</>
			}
			card={
				upNext !== null ? (
					<UpNext label={labelOf(playlist[upNext], upNext)} onPlay={goNext} onCancel={cancel} />
				) : waiting || over ? (
					<p className="etlp-words etlp-next">{waiting ? 'Waiting for the next map' : 'The match is over'}</p>
				) : undefined
			}
			timeline={
				<Timeline
					clock={clock}
					lengthMs={playback.lengthMs}
					rounds={rounds}
					events={events}
					renderPreview={options.renderPreview}
					wide={layout !== 'desk'}
					onSeek={viewer.seek}
				/>
			}
		/>
	);
}

const isPlayersDemo = (recording: string | File) =>
	/\.dm_\d+$/i.test(typeof recording === 'string' ? recording.replace(/[?#].*/, '') : recording.name);
