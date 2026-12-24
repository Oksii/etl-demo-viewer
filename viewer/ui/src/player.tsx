import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import broadcastHud from './broadcast-hud.dat';
import broadcastConfig from './broadcast.cfg';
import { useClock } from './clock.ts';
import type { Item, ItemChanges, PlayerOptions, Round, TimelineEvent } from './options.ts';
import { PlayerList, PlayersButton } from './players.tsx';
import { Select } from './select.tsx';
import { Shell } from './shell.tsx';
import { Cover } from './stage.tsx';
import { Timeline } from './timeline.tsx';
import { useLayout } from './use-layout.ts';
import { useViewer } from './use-viewer.ts';
import { STYLES_URL } from './viewer.ts';

/** Playback begins this long before the first round, not in the warmup. */
const LEAD_IN_MS = 3_000;
/** How often the page hears where playback is. */
const TELL_EVERY_MS = 5_000;

const HUD_KEY = 'demo-viewer-hud';
/** The game's own HUD, by the number cg_altHud has for it. */
const GAME_HUD = '0';

/** Fills the element with the player. The game starts once in a page: load it again for another. */
export function mountPlayer(element: HTMLElement, options: PlayerOptions) {
	const root = createRoot(element);
	const changes = new Map<number, ItemChanges>();
	const render = () => root.render(<Player options={options} changes={new Map(changes)} />);
	render();
	return {
		/** What was not known yet of an item of the playlist, or is different now. */
		update: (item: number, change: ItemChanges) => {
			changes.set(item, { ...changes.get(item), ...change });
			render();
		},
		unmount: () => root.unmount(),
	};
}

function Player({ options, changes }: { options: PlayerOptions; changes: ReadonlyMap<number, ItemChanges> }) {
	const index = options.start?.item ?? 0;
	const entry = options.playlist[index];
	const [item, setItem] = useState(() => (typeof entry === 'function' ? null : entry));
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if (typeof entry !== 'function') return;
		entry().then(setItem, (error: unknown) => {
			console.error(error);
			setFailed(true);
		});
	}, [entry]);
	return (
		<>
			<link rel="stylesheet" href={STYLES_URL} precedence="default" />
			{item ? (
				<Playing item={{ ...item, ...changes.get(index) }} index={index} options={options} />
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

function Playing({ item, index, options }: { item: Item; index: number; options: PlayerOptions }) {
	const { rounds = NO_ROUNDS, events = NO_EVENTS, playerNames } = item;
	const huds = options.huds ?? [];
	const [hud, setHud] = useState(() => {
		const kept = localStorage.getItem(HUD_KEY);
		return kept !== null && (kept === GAME_HUD || huds.includes(kept)) ? kept : (options.pickedHud ?? GAME_HUD);
	});
	// A player's own demo shows nobody else.
	const several = !isPlayersDemo(item.recording);
	const { config = '', hud: hudFile = '' } =
		several && options.config === undefined && options.hud === undefined
			? { config: broadcastConfig, hud: broadcastHud }
			: options;
	const viewer = useViewer({
		recording: item.recording,
		map: item.map,
		config: `${config}\n${huds.length > 0 ? `set cg_altHud "${hud}"` : ''}`,
		hud: hudFile,
		binds: options.binds ?? [],
		teams: item.teams ?? [],
		paksUrl: options.paksUrl,
		mapsUrl: options.mapsUrl,
		onLog: options.onLog,
		onReady: options.onReady,
		start: {
			atMs: options.start?.time ?? Math.max(0, (rounds[0]?.startMs ?? 0) - LEAD_IN_MS),
			slot: options.start?.slot ?? null,
		},
	});
	const { clock, playback, shown } = viewer;
	const { followed } = playback;
	const layout = useLayout();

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
			players={several ? <PlayersButton {...list} keys={layout === 'desk'} /> : undefined}
			playerList={several ? <PlayerList {...list} /> : undefined}
			hud={
				huds.length > 0 ? (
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
