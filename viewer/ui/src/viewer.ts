import type { Bind } from './binds.ts';

// viewer.js is served next to this file's bundle. viewer/README.md describes it.

export type ViewerState = {
	/** False while loading and jumping. */
	active: boolean;
	/** ms from the start of the recording; -1 while not active. */
	time: number;
	length: number;
	/** The slot asked to follow, -1 in the free camera. */
	wanted: number;
	paused: 0 | 1;
	ended: 0 | 1;
	/** The recording is still being written. */
	live: 0 | 1;
	/** It ran out, and goes on when there is more. */
	waiting: 0 | 1;
	speed: number;
	/** The scoreboard is up. */
	scores: boolean;
	/** Players show through walls. */
	wallhack: boolean;
};

export type ViewerPlayer = {
	slot: number;
	team: 'axis' | 'allies' | 'spectator';
	/** With its colour codes. */
	name: string;
};

/** One recording for the viewer. */
export type ViewerRecording = Pick<ViewerOptions, 'recording' | 'live' | 'map'> & { teams?: ViewerOptions['teams'] };

/** Texts of a config and of a hud file. */
export type Look = { config: string; hud: string };

export type Viewer = {
	/** Downloads another recording; what it gives plays it in place of this one. */
	prepare: (
		next: ViewerRecording,
		onProgress: (stage: 'download', loaded: number, total: number) => void,
	) => Promise<() => Promise<void>>;
	state: () => ViewerState;
	players: () => ViewerPlayer[];
	play: () => void;
	pause: () => void;
	seek: (ms: number) => void;
	setSpeed: (speed: number) => void;
	setMaxFps: (fps: number) => void;
	setVolume: (volume: number) => void;
	setHud: (name: string) => void;
	setLook: (look: Look) => void;
	follow: (slot: number) => void;
	followNext: (step: number) => void;
	followNearest: () => void;
	toggleCamera: () => void;
	fly: (forward: number, right: number, up: number) => void;
	turn: (right: number, down: number) => void;
	toggleScores: () => void;
	toggleWallhack: () => void;
	close: () => void;
};

export type ViewerErrorReason =
	'license' | 'webgl' | 'browser' | 'recording' | 'format' | 'mod' | 'map' | 'files' | 'engine';

export type ViewerOptions = {
	canvas: HTMLCanvasElement;
	recording: string | File;
	live?: boolean;
	map?: string;
	licenseAccepted: boolean;
	config: string;
	hud: string;
	binds: Bind[];
	teams: { name: string; score?: number; slots: number[] }[];
	volume: number;
	phone: boolean;
	paksUrl?: string;
	mapsUrl?: string;
	onMap: (map: string) => void;
	onLoading: (stage: 'download' | 'map', loaded: number, total: number) => void;
	onError: (error: Error) => void;
	onChat: () => void;
	onLog?: (line: string) => void;
};

const beside = (file: string) => new URL(file, import.meta.url).href;

export const LICENSE_URL = beside('ET-EULA.txt');
export const STYLES_URL = beside('player.css');

export async function createViewer(options: ViewerOptions): Promise<Viewer> {
	const module = (await import(beside('viewer.js'))) as { createViewer: (options: ViewerOptions) => Promise<Viewer> };
	return module.createViewer(options);
}

/** Why the viewer gave up; "engine" for anything it has no reason for. */
export function viewerErrorReason(error: unknown): ViewerErrorReason {
	return (error as { reason?: ViewerErrorReason }).reason ?? 'engine';
}
