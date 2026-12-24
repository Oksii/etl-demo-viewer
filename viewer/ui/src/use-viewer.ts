import { useEffect, useRef, useState } from 'react';
import {
	createViewer,
	type Viewer,
	type ViewerErrorReason,
	type ViewerOptions,
	type ViewerPlayer,
	viewerErrorReason,
} from './viewer.ts';
import type { Bind } from './binds.ts';
import { type Clock, createClock } from './clock.ts';
import { TOUCH_QUERY } from './use-layout.ts';

export type ViewerStage =
	| { name: 'download'; loaded: number; total: number }
	| { name: 'map' }
	| { name: 'jump'; toMs: number }
	| { name: 'playing' }
	| { name: 'failed'; reason: ViewerErrorReason };

export type Playback = {
	playing: boolean;
	speed: number;
	/** The slot followed, null in the free camera. */
	followed: number | null;
	lengthMs: number;
	scores: boolean;
	wallhack: boolean;
};

/** What to play and how; read once, the game starts only once in a page. */
export type ViewerSource = Pick<
	ViewerOptions,
	'recording' | 'map' | 'config' | 'hud' | 'teams' | 'paksUrl' | 'mapsUrl' | 'onLog'
> & {
	binds: Bind[];
	/** The viewer, once it plays. */
	onReady?: (viewer: Viewer) => void;
	/** Where it begins, and on whom: the first player for null. */
	start: { atMs: number; slot: number | null };
};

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
		speed: 1,
		followed: source.start.slot,
		lengthMs: 0,
		scores: false,
		wallhack: false,
	});
	const [prompting, setPrompting] = useState(false);
	const viewer = useRef<Viewer>(null);
	const initial = useRef({ source, volume, capped });

	useEffect(() => {
		const element = canvas.current;
		if (!licensed || !element) return;
		const { start, onReady, ...played } = initial.current.source;
		let gone = false;
		let frame = 0;

		const fail = (error: unknown) => {
			if (gone) return;
			console.error(error);
			cancelAnimationFrame(frame);
			setStage({ name: 'failed', reason: viewerErrorReason(error) });
		};

		const watch = (running: Viewer) => {
			let begun = false;
			let seenPlayers = '';
			let nextPlayersAt = 0;
			let seenPlayback = '';
			const tick = () => {
				frame = requestAnimationFrame(tick);
				const state = running.state();
				if (!state.active) return;
				if (!begun) {
					const { atMs, slot } = start;
					// A player's own demo begins on that player.
					if (state.wanted < 0) {
						const first = slot ?? running.players().find((p) => p.team === 'axis')?.slot;
						if (first === undefined) return;
						running.follow(first);
					}
					begun = true;
					if (atMs > 0) {
						clock.set(atMs);
						setStage({ name: 'jump', toMs: atMs });
						running.seek(atMs);
						return;
					}
				}
				clock.set(state.time);
				setStage((s) => (s.name === 'playing' ? s : { name: 'playing' }));
				const now: Playback = {
					playing: !state.paused && !state.ended,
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
			phone: window.matchMedia(TOUCH_QUERY).matches,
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
		const toMs = Math.max(0, Math.min(ms, playback.lengthMs));
		clock.set(toMs);
		setStage({ name: 'jump', toMs });
		viewer.current.seek(toMs);
	};

	return {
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
