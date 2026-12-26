import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Live } from './live-button.tsx';
import type { Entry, Item, ItemChanges } from './options.ts';
import { LIVE_MS, type Start, type useViewer } from './use-viewer.ts';

/** The next map is downloaded this long before the end of the one that plays. */
const AHEAD_MS = 120_000;
/** Playback begins this long before the first round, not in the warmup. */
const LEAD_IN_MS = 3_000;

export const beginning = (item: Item) => Math.max(0, (item.rounds?.[0]?.startMs ?? 0) - LEAD_IN_MS);

export const loadEntry = (entry: Entry) => ('load' in entry ? entry.load() : Promise.resolve(entry));

export const labelOf = (entry: Entry, index: number) =>
	entry.label ?? ('load' in entry ? undefined : entry.map) ?? `Map ${index + 1}`;

type Ahead = { index: number; item: Promise<Item>; prepared: Promise<() => Promise<void>> };

/** Which recording of the list plays, and how it goes on to another. */
export function usePlaylist(
	playlist: readonly Entry[],
	/** The match goes on: more maps will come. */
	more: boolean,
	first: { index: number; item: Item },
	changes: ReadonlyMap<number, ItemChanges>,
	viewer: ReturnType<typeof useViewer>,
) {
	const [current, setCurrent] = useState(first);
	const [cancelled, setCancelled] = useState(false);
	const ahead = useRef<Ahead>(null);
	const changing = useRef(false);
	const progress = useRef({ loaded: 0, total: 0 });

	const { clock, playback, shown } = viewer;
	const next = current.index + 1 < playlist.length ? current.index + 1 : null;

	const prepare = (index: number): Ahead => {
		progress.current = { loaded: 0, total: 0 };
		const item = loadEntry(playlist[index]);
		const prepared = item.then(async ({ recording, live, map, teams }) => {
			const play = await viewer.prepare({ recording, live, map, teams }, (loaded, total) => {
				if (ahead.current?.index !== index) return;
				progress.current = { loaded, total };
				if (changing.current) viewer.showProgress(loaded, total);
			});
			if (!play) throw new Error('The viewer is gone.');
			return play;
		});
		return { index, item, prepared };
	};

	/** `latest` is for one still being written: its latest moment, not its first round. */
	const go = async (index: number, latest: boolean) => {
		if (changing.current || index === current.index) return;
		changing.current = true;
		if (ahead.current?.index !== index) ahead.current = prepare(index);
		const { item, prepared } = ahead.current;
		const start = item.then((it): Start => ({
			atMs: latest && it.live ? Infinity : beginning({ ...it, ...changes.get(index) }),
			slot: null,
		}));
		const changed = viewer.change(prepared, start);
		viewer.showProgress(progress.current.loaded, progress.current.total);
		await item.then(
			(it) => setCurrent({ index, item: it }),
			() => {}, // `change` says so
		);
		await changed;
		ahead.current = null;
		changing.current = false;
		setCancelled(false);
	};

	const lookAhead = useEffectEvent(() => {
		if (next === null || ahead.current || playback.lengthMs - clock.now() > AHEAD_MS) return;
		const begun = prepare(next);
		ahead.current = begun;
		// If its turn comes it is tried again.
		begun.prepared.catch(() => {
			if (ahead.current === begun && !changing.current) ahead.current = null;
		});
	});
	useEffect(() => {
		if (!shown || next === null) return;
		const timer = setInterval(lookAhead, 5_000);
		return () => clearInterval(timer);
	}, [shown, next]);

	// Back from the end, it counts down again the next time.
	if (cancelled && !playback.ended) setCancelled(false);

	// Whoever watched the last map to its end goes on with the next one as soon as there is one.
	const waiting = playback.ended && next === null && more;
	const [waited, setWaited] = useState(false);
	if (waiting && !waited) setWaited(true);
	if (!playback.ended && waited) setWaited(false);
	const goOn = useEffectEvent((index: number) => void go(index, true));
	useEffect(() => {
		if (waited && next !== null) goOn(next);
	}, [waited, next]);

	const last = playlist.length - 1;
	const lastEntry = playlist[last];
	const inLast = current.index === last;
	const isLive: boolean = more || (inLast ? playback.live : 'live' in lastEntry && Boolean(lastEntry.live));

	return {
		...current,
		go: (index: number) => void go(index, true),
		/** The next one from its beginning, after this one. */
		goNext: () => next !== null && void go(next, false),
		/** Nothing while the match is not live. */
		live: isLive
			? ({
					isHere: (now: number) =>
						inLast && (playback.ended || (playback.live && playback.lengthMs - now < LIVE_MS)),
					go: () => (inLast ? viewer.seek(playback.lengthMs) : void go(last, true)),
				} satisfies Live)
			: undefined,
		/** At the end of the last map so far. */
		waiting,
		/** At the end of a match that was live. */
		over: playback.ended && next === null && !more && Boolean(current.item.live),
		/** What to offer at the end of this one. */
		upNext: next !== null && playback.ended && !cancelled && !waited ? next : null,
		cancel: () => setCancelled(true),
	};
}
