import { useEffect, useRef, useState } from 'react';
import {
	createViewer,
	type Look,
	type Viewer,
	type ViewerErrorReason,
	type ViewerOptions,
	type ViewerPlayer,
	type ViewerRecording,
	viewerErrorReason,
} from './viewer.ts';
import type { Bind } from './binds.ts';
import { type Clock, createClock } from './clock.ts';
import { touchQuery } from './use-layout.ts';

export type ViewerStage =
	| { name: 'download'; loaded: number; total: number }
	| { name: 'map' }
	| { name: 'jump'; toMs: number }
	| { name: 'playing' }
	/** `atMs` is where in the recording it stopped, if it was playing. */
	| { name: 'failed'; reason: ViewerErrorReason; atMs?: number };

export type Playback = {
	playing: boolean;
	/** At the end of the recording. */
	ended: boolean;
	/** The recording is still being written. */
	live: boolean;
	/** It ran out, and goes on when there is more. */
	waiting: boolean;
	speed: number;
	/** The slot followed, null in the free camera. */
	followed: number | null;
	lengthMs: number;
	scores: boolean;
	wallhack: boolean;
};

/** What to play first and how; read once, the game starts only once in a page. */
export type ViewerSource = Pick<
	ViewerOptions,
	'recording' | 'live' | 'map' | 'config' | 'hud' | 'teams' | 'paksUrl' | 'mapsUrl' | 'onLog'
> & {
	binds: Bind[];
	/** The page can make it small: that is no phone. */
	movable: boolean;
	/** The viewer, once it plays. */
	onReady?: (viewer: Viewer) => void;
	start: Start;
};

/** Where a recording begins, and on whom: the first player for null. Past the latest moment it is that one. */
export type Start = { atMs: number; slot: number | null };

/** What is kept between playback and the latest moment of a recording still being written: it comes in pieces, and at times late. */
const BEHIND_MS = 15_000;
/** This close to the latest moment is live. */
export const LIVE_MS = 30_000;
/** The last moment to jump to. */
const lastMoment = (lengthMs: number, live: boolean) => Math.max(0, lengthMs - (live ? BEHIND_MS : 0));

/** How long a recording without players waits for one before it plays all the same: a leftover of the map may have none at all. */
const NOBODY_MS = 3000;
/** What a phone draws when asked to stay cool. */
const CAPPED_FPS = 30;

const LICENSE_KEY = 'demo-viewer-license';
const VOLUME_KEY = 'demo-viewer-volume';
const CAPPED_KEY = 'demo-viewer-30-fps';

/**
 * The game on the canvas, playing the recording, and what it is up to: what
 * changes every frame on the clock, the rest as state.
 */
export function useViewer(source: ViewerSource) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const [licensed, setLicensed] = useState(() => localStorage.getItem(LICENSE_KEY) === 'accepted');
	const [volume, setVolume] = useState(() => Number(localStorage.getItem(VOLUME_KEY) ?? 0.5));
	const [capped, setCapped] = useState(() => localStorage.getItem(CAPPED_KEY) === 'on');
	const [map, setMap] = useState(source.map ?? '');
	const [clock] = useState<Clock>(createClock);
	const [stage, setStage] = useState<ViewerStage>({
		name: 'download',
		loaded: 0,
		total: 0,
	});
	const [players, setPlayers] = useState<ViewerPlayer[]>([]);
	const [playback, setPlayback] = useState<Playback>({
		playing: true,
		ended: false,
		live: false,
		waiting: false,
		speed: 1,
		followed: source.start.slot,
		lengthMs: 0,
		scores: false,
		wallhack: false,
	});
	const [prompting, setPrompting] = useState(false);
	const viewer = useRef<Viewer>(null);
	/** Where the recording that comes up begins, until it did. `like` is who was followed in the one before. */
	const begin = useRef<(Start & { change?: { like: string | undefined }; nobodySince?: number }) | null>(
		source.start,
	);
	/** Another recording comes, and this one has nothing more to say. */
	const leaving = useRef(false);
	const initial = useRef({ source, volume, capped });

	useEffect(() => {
		const element = canvas.current;
		if (!licensed || !element) return;
		const { onReady, movable, start: _, ...played } = initial.current.source;
		let gone = false;
		let frame = 0;

		const fail = (error: unknown) => {
			if (gone) return;
			console.error(error);
			cancelAnimationFrame(frame);
			const atMs = begin.current || leaving.current ? undefined : clock.now();
			setStage({ name: 'failed', reason: viewerErrorReason(error), atMs });
		};

		const watch = (running: Viewer) => {
			let seenPlayers = '';
			let nextPlayersAt = 0;
			let seenPlayback = '';
			const tick = () => {
				frame = requestAnimationFrame(tick);
				const state = running.state();
				if (!state.active || leaving.current) return;
				if (begin.current) {
					const { slot, change } = begin.current;
					const atMs = Math.min(begin.current.atMs, lastMoment(state.length, Boolean(state.live)));
					// Not for a recording that has only just begun: the map would load again.
					const jumps = atMs > 0 && !(state.live && state.length < LIVE_MS);
					let chosen = true;
					// A player's own demo begins on that player.
					if (state.wanted < 0 || change) {
						const there = running.players().filter((p) => p.team !== 'spectator');
						const first =
							slot ??
							there.find((p) => p.name === change?.like)?.slot ??
							there.find((p) => p.team === 'axis')?.slot ??
							(jumps ? undefined : there[0]?.slot);
						if (first !== undefined) running.follow(first);
						else if (jumps) chosen = false;
						else {
							const { nobodySince = performance.now() } = begin.current;
							begin.current = { ...begin.current, nobodySince };
							if (performance.now() - nobodySince < NOBODY_MS) return;
						}
					}
					// A long warmup can begin with everybody a spectator: then it is chosen after the jump.
					begin.current = chosen ? null : { ...begin.current, atMs: 0 };
					setPlayback((p) => ({ ...p, ended: false, lengthMs: state.length }));
					if (jumps) {
						clock.set(atMs);
						setStage({ name: 'jump', toMs: atMs });
						running.seek(atMs);
						return;
					}
				}
				if (state.live && state.speed > 1 && state.length - state.time < BEHIND_MS) {
					running.setSpeed(1); // it caught up
				}
				clock.set(state.time);
				setStage((s) => (s.name === 'playing' ? s : { name: 'playing' }));
				const now: Playback = {
					playing: !state.paused && !state.ended,
					ended: Boolean(state.ended),
					live: Boolean(state.live),
					waiting: Boolean(state.waiting),
					speed: Number(state.speed.toFixed(2)),
					followed: state.wanted < 0 ? null : state.wanted,
					lengthMs: state.length,
					scores: state.scores,
					wallhack: state.wallhack,
				};
				if (JSON.stringify(now) !== seenPlayback) {
					seenPlayback = JSON.stringify(now);
					setPlayback(now);
				}
				// Rarely another list, and one to read for every frame.
				if (performance.now() < nextPlayersAt) return;
				nextPlayersAt = performance.now() + 250;
				const there = running.players().filter((p) => p.team !== 'spectator');
				if (JSON.stringify(there) !== seenPlayers) {
					seenPlayers = JSON.stringify(there);
					setPlayers(there);
				}
			};
			tick();
		};

		createViewer({
			...played,
			canvas: element,
			licenseAccepted: true,
			volume: initial.current.volume,
			phone: window.matchMedia(touchQuery(movable)).matches,
			onMap: setMap,
			onLoading: (name, loaded, total) => {
				// While jumping the map loads again.
				if (gone || viewer.current) return;
				setStage(name === 'map' ? { name } : { name, loaded, total });
			},
			onError: fail,
			onChat: () => setPrompting(true),
		}).then((running) => {
			if (gone) {
				running.close();
				return;
			}
			viewer.current = running;
			if (initial.current.capped) running.setMaxFps(CAPPED_FPS);
			watch(running);
			onReady?.(running);
		}, fail);
		return () => {
			gone = true;
			cancelAnimationFrame(frame);
			viewer.current?.close();
			viewer.current = null;
		};
	}, [clock, licensed]);

	const seek = (ms: number) => {
		if (!viewer.current) return;
		const toMs = Math.max(0, Math.min(ms, lastMoment(playback.lengthMs, playback.live)));
		// On from the latest moment there is nowhere to go.
		if (playback.live && ms > clock.now() && toMs <= clock.now()) return;
		clock.set(toMs);
		setStage({ name: 'jump', toMs });
		viewer.current.seek(toMs);
	};

	const fail = (error: unknown) => {
		console.error(error);
		viewer.current?.pause();
		setStage({ name: 'failed', reason: viewerErrorReason(error) });
	};

	return {
		/** Downloads another recording meanwhile. What it gives plays it, for `change`. */
		prepare: (next: ViewerRecording, onProgress: (loaded: number, total: number) => void) =>
			viewer.current?.prepare(next, (_, loaded, total) => onProgress(loaded, total)),
		/** Puts another recording in this one's place once it is downloaded. */
		change: async (prepared: Promise<() => Promise<void>>, start: Promise<Start>) => {
			leaving.current = true;
			setStage({ name: 'download', loaded: 0, total: 0 });
			viewer.current?.pause();
			try {
				const play = await prepared;
				setStage({ name: 'map' });
				const { followed } = playback;
				const like = players.find((p) => p.slot === followed)?.name;
				const from = await start;
				await play();
				begin.current = { ...from, change: { like } };
				leaving.current = false;
			} catch (error) {
				fail(error);
			}
		},
		/** How far the download is that `change` waits for. */
		showProgress: (loaded: number, total: number) =>
			setStage((s) => (s.name === 'download' ? { name: 'download', loaded, total } : s)),
		canvas,
		binds: source.binds,
		licensed,
		acceptLicense: () => {
			localStorage.setItem(LICENSE_KEY, 'accepted');
			setLicensed(true);
		},
		map,
		clock,
		stage,
		players,
		playback,
		/** Whether there is a picture. */
		shown: playback.lengthMs > 0 && (stage.name === 'playing' || stage.name === 'jump'),
		seek,
		toggle: () => (playback.playing ? viewer.current?.pause() : viewer.current?.play()),
		follow: (slot: number) => viewer.current?.follow(slot),
		followNext: (step: number) => viewer.current?.followNext(step),
		followNearest: () => viewer.current?.followNearest(),
		toggleCamera: () => viewer.current?.toggleCamera(),
		fly: (forward: number, right: number, up: number) => viewer.current?.fly(forward, right, up),
		turn: (right: number, down: number) => viewer.current?.turn(right, down),
		toggleScores: () => viewer.current?.toggleScores(),
		toggleWallhack: () => viewer.current?.toggleWallhack(),
		setSpeed: (speed: number) => viewer.current?.setSpeed(speed),
		setHud: (name: string) => viewer.current?.setHud(name),
		/** The map loads again for it, as for a jump. */
		setLook: (look: Look) => {
			setStage({ name: 'jump', toMs: clock.now() });
			viewer.current?.setLook(look);
		},
		/** Whether the line for commands is open. */
		prompting,
		setPrompting,
		/** Whether it draws fewer pictures, for a phone to stay cool. */
		capped,
		toggleCapped: () => {
			setCapped(!capped);
			viewer.current?.setMaxFps(capped ? 0 : CAPPED_FPS);
			localStorage.setItem(CAPPED_KEY, capped ? 'off' : 'on');
		},
		volume,
		setVolume: (v: number) => {
			setVolume(v);
			viewer.current?.setVolume(v);
			localStorage.setItem(VOLUME_KEY, String(v));
		},
	};
}
