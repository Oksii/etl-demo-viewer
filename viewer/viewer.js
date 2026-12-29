// Plays an ETLTV recording or a player's demo on a canvas with ET: Legacy's own client.
//
//   const viewer = await createViewer({ canvas, recording: '/demo.tv_84', map: 'supply', licenseAccepted: true });
//   viewer.follow(3);
//
// README.md lists the options and what a viewer can do. The page owns the mouse
// and the keyboard: the engine only gets commands, and movement in the free camera.

import createETL from './engine/etl.js';
import { createFeed } from './feed.js';
import { createMemory } from './memory.js';
import { openPak } from './pak.js';
import { createSound } from './sound.js';
import { load, save } from './store.js';
import { createTeams, TEAM_CVARS } from './teams.js';

export const LICENSE_URL = new URL('ET-EULA.txt', import.meta.url).href;

const PAKS = 'https://dl.etl.lol/game/et/etmain/';
const MAPS = 'https://dl.etl.lol/maps/et/etmain/';
/** Enough of a recording for its first message, which names the map and the paks. */
const START = 256 * 1024;
/** A module with one SIMD instruction, which the engine is full of: not in Safari before 16.4. */
const SIMD = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11);
// the free 2003 release and its last patch: these never change
const PAK0_SIZE = 228138631;
const PAK0_MAPS = ['battery', 'fueldump', 'goldrush', 'oasis', 'radar', 'railgun'];
/** Half the textures' size: phones close a page that takes too much memory. */
const PHONE_CONFIG = 'set r_picmip 1\nset r_ext_texture_filter_anisotropic 2\n';
/** As many pixels as 1080p has: a phone's screen has more than it can draw or anyone sees. */
const PHONE_PIXELS = 1920 * 1080;
const NAME = /^[\w.+-]+$/;
const HUDS = '/home/legacy/profiles/viewer/huds';

/** The cvars a config sets. */
const cvarsIn = (config) => new Set([...config.matchAll(/^\s*set[asu]?\s+(\w+)/gim)].map(([, name]) => name.toLowerCase()));

export class ViewerError extends Error {
	/** @param {'license'|'webgl'|'browser'|'recording'|'format'|'mod'|'map'|'files'|'engine'} reason */
	constructor(reason, message) {
		super(message);
		this.reason = reason;
	}
}

const joined = async (parts) => new Uint8Array(await new Blob(parts).arrayBuffer());

/** Downloads, telling onLoading how far they are together. */
function createDownloads(onLoading) {
	let loaded = 0;
	let total = 0;
	let stopped = false;
	const report = () => stopped || onLoading('download', loaded, total);
	const onBytes = (bytes) => { loaded += bytes; report(); };
	const onSize = (bytes) => { total += bytes; report(); };

	/** onStart gets the first START bytes as soon as they are there. */
	const download = async (url, reason, onStart = () => {}) => {
		const response = await fetch(url).catch(() => null);
		if (!response?.ok) {
			throw new ViewerError(reason, `${url}: ${response ? `HTTP ${response.status}` : 'no answer'}`);
		}
		onSize(Number(response.headers.get('Content-Length')) || 0);
		const parts = [];
		let size = 0;
		let started = false;
		for (const reader = response.body.getReader(); ;) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			parts.push(value);
			size += value.length;
			onBytes(value.length);
			if (!started && size >= START) {
				started = true;
				onStart(await joined(parts));
			}
		}
		const bytes = await joined(parts);
		if (!started) {
			onStart(bytes);
		}
		return bytes;
	};
	/** A pak that is kept whole, and asked about only when it may have changed. */
	const pak = async (url, reason, fixed) => {
		const [kept] = await load([url]);
		if (kept && fixed) {
			return kept.bytes;
		}
		const head = await fetch(url, { method: 'HEAD' }).catch(() => null);
		const tag = head?.headers.get('ETag') ?? head?.headers.get('Last-Modified');
		if (kept && (!head || (tag && kept.tag === tag))) {
			return kept.bytes;
		}
		const bytes = await download(url, reason);
		save([[url, { tag, bytes: bytes.slice() }]]); // the engine takes the other over
		return bytes;
	};
	return {
		download,
		pak,
		onBytes,
		onSize,
		/** Says no more: they are done, or one failed and the others go on for a moment. */
		stop() {
			stopped = true;
			return [loaded, total];
		},
	};
}

const isPlayersDemo = (recording) => /\.dm_84$/i.test(typeof recording === 'string' ? new URL(recording, location.href).pathname : recording.name);

export async function createViewer({
	canvas,
	recording,
	live = false,
	map = '',
	licenseAccepted = false,
	config = '',
	hud = '',
	binds = [],
	teams = [],
	volume = 0.5,
	paused = false,
	phone = false,
	paksUrl = PAKS,
	mapsUrl = MAPS,
	onMap = () => {},
	onLoading = () => {},
	onError = () => {},
	onChat = () => {},
	onLog = () => {},
}) {
	if (!licenseAccepted) {
		throw new ViewerError('license', 'The game files need their licence accepted first.');
	}
	if (!document.createElement('canvas').getContext('webgl2')) {
		throw new ViewerError('webgl', 'This browser has no WebGL 2.');
	}
	if (!WebAssembly.validate(SIMD)) {
		throw new ViewerError('browser', 'This browser cannot run WebAssembly with SIMD.');
	}

	const ofPlayer = isPlayersDemo(recording);
	const feeds = new Set(); // of recordings still being written
	const stopFeeds = () => {
		feeds.forEach((feed) => feed.close());
		feeds.clear();
	};

	const own = (download, file) => download(new URL(file, import.meta.url).href, 'engine');
	const list = async (name) => (await fetch(new URL(`${name}.json`, import.meta.url)).catch(() => null))?.json().catch(() => null);
	/** The blocks of pak0 a map needs. */
	const blocks = async ({ map }) => (await list(`maps/${map.toLowerCase()}`)) ?? (await list('maps/common')) ?? [];
	/** Begins to download a recording, its map's paks and a better radar picture. */
	const gather = ({ recording, live = false, map = '' }, { download, pak }, onMap) => {
		const start = {}; // Promise.withResolvers is not in Safari before 17.4
		start.promise = new Promise((resolve, reject) => Object.assign(start, { resolve, reject }));
		start.promise.catch(() => {});
		const bytes = (async () => {
			if (live) {
				const feed = createFeed(recording, await download(recording, 'recording'));
				feeds.add(feed);
				await feed.begun;
				start.resolve(feed.peek());
				return feed;
			}
			if (typeof recording === 'string') {
				return download(recording, 'recording', start.resolve);
			}
			const bytes = new Uint8Array(await recording.arrayBuffer());
			start.resolve(bytes);
			return bytes;
		})();
		/** What the recording says about its server. */
		const about = (async () => {
			const [{ FS, ...Module }, bytes] = await Promise.all([engine, start.promise]);
			FS.writeFile('/start', bytes.subarray(0, START));
			const read = (name) => {
				const [path, key] = ['/start', name].map((text) => Module.stringToNewUTF8(text));
				const value = Module.UTF8ToString(Module._Viewer_RecordingInfo(path, key));
				Module._free(path);
				Module._free(key);
				return value;
			};
			const [mod, name, paks] = [read('fs_game'), map || read('mapname'), read('sv_referencedPakNames')];
			FS.unlink('/start');
			if (!NAME.test(name)) {
				throw new ViewerError('format', 'This is no recording of the game.');
			}
			if (ofPlayer && mod !== 'legacy') {
				throw new ViewerError('mod', `Recorded with ${mod || 'no mod'}, not ET: Legacy.`);
			}
			onMap(name);
			return { map: name, paks };
		})();
		about.catch(() => {});
		/** The map's pak, by the name the recording gives it: et_brewdog is in et_brewdog_b7. None for a map of pak0's. */
		const mapPaks = async ({ map, paks }) => {
			const all = paks.split(' ');
			const names = all[0] ? all.filter((name) => /^etmain\/[\w.+-]+$/.test(name) && !/\/pak[012]$/.test(name)).map((name) => name.slice(7)) : [map];
			const original = PAK0_MAPS.includes(map.toLowerCase()); // some servers write Radar
			// one begun as the server changed maps has the new map's name, but still the old one's pak
			if (!original && !names.some((name) => name.toLowerCase().startsWith(map.toLowerCase()))) {
				names.push(...new Set([map, map.toLowerCase()]));
			}
			const found = await Promise.allSettled(names.map((name) => pak(`${mapsUrl}${name}.pk3`, 'map', false).then((bytes) => [`etmain/${name}.pk3`, bytes])));
			if (names.length && !found.some((f) => f.value) && !original) {
				throw found[0].reason;
			}
			// one that is missing may be some server's extra
			return found.flatMap((f) => (f.value ? [f.value] : []));
		};
		/** What the map takes from other maps' paks, where it does (filler/). By that name every other pak goes before it. */
		const filler = async ({ map }) => {
			const maps = await list('filler/index');
			return maps?.includes(map.toLowerCase()) ? [['etmain/0_filler.pk3', await own(download, 'filler/filler.pk3')]] : [];
		};
		/** A better picture of the map for the radar, where there is one. */
		const levelshots = async ({ map }) => {
			const maps = await list('levelshots/index');
			const name = map.toLowerCase(); // servers write it as they like
			return maps?.includes(name) ? [['etmain/zzz_levelshots.pk3', await own(download, `levelshots/${name}.pk3`)]] : [];
		};
		return {
			about,
			paks: Promise.all([about.then(mapPaks), about.then(filler), about.then(levelshots)]).then((all) => all.flat()),
			demo: bytes,
		};
	};

	canvas.id = 'canvas'; // SDL looks it up by that
	const { getContext } = HTMLCanvasElement.prototype;
	canvas.getContext = function (type, attributes) {
		return getContext.call(this, type, { ...attributes, alpha: false, antialias: false, powerPreference: 'high-performance' });
	};
	const sound = await createSound();
	sound.setVolume(volume);
	const log = (line) => onLog(line.replace(/\x1b\[[\d;]*m/g, ''));

	const engine = createETL({
		canvas,
		SDL2: sound.sdl,
		print: log,
		printErr: log,
		stdin: () => null,
		locateFile: (file) => new URL(`engine/${file}`, import.meta.url).href,
	});
	const downloads = createDownloads(onLoading);
	const { about, paks, demo } = gather({ recording, live, map }, downloads, onMap);
	const demoPath = (name) => (ofPlayer ? `legacy/demos/${name}.dm_84` : `legacy/tvdemos/${name}.tv_84`);
	let Module, pak0, mapFiles, first, files;
	try {
		[Module, pak0, mapFiles, first, ...files] = await Promise.all([
			engine,
			about.then(blocks).then((list) => openPak(`${paksUrl}pak0.pk3`, PAK0_SIZE, list, downloads.onBytes, downloads.onSize)).catch((e) => {
				throw e instanceof ViewerError ? e : new ViewerError('files', e.message);
			}),
			paks,
			demo,
			downloads.pak(`${paksUrl}pak1.pk3`, 'files', true).then((bytes) => ['etmain/pak1.pk3', bytes]),
			downloads.pak(`${paksUrl}pak2.pk3`, 'files', true).then((bytes) => ['etmain/pak2.pk3', bytes]),
			...['cgame.mp.wasm32.so', 'ui.mp.wasm32.so', 'tvgame.mp.wasm32.so', 'etjs_legacy_assets.pk3'].map(async (name) => [`legacy/${name}`, await own(downloads.download, `engine/legacy/${name}`)]),
		]);
	} catch (error) {
		downloads.stop();
		stopFeeds();
		sound.close();
		throw error;
	}

	const { FS } = Module;
	const write = (path, data) => {
		const parts = path.split('/').slice(1, -1);
		parts.reduce((folder, part) => {
			const next = `${folder}/${part}`;
			if (!FS.analyzePath(next).exists) {
				FS.mkdir(next);
			}
			return next;
		}, '');
		FS.writeFile(path, data, { canOwn: true });
	};
	let playing = 0; // which recording, counted from the first
	/** Puts a recording where the engine reads it, and adds to it what is still to come. */
	const place = (recording) => {
		const path = `/etl/${demoPath(`recording${playing}`)}`;
		if (recording instanceof Uint8Array) {
			write(path, recording);
			Module._Viewer_Grown(0);
			return;
		}
		const { bytes, live } = recording.take((more, live) => {
			const file = FS.open(path, 'a');
			FS.write(file, more, 0, more.length);
			FS.close(file);
			Module._Viewer_Grown(live ? 1 : 0);
		});
		write(path, bytes);
		Module._Viewer_Grown(live ? 1 : 0);
	};
	for (const [path, bytes] of [...files, ...mapFiles]) {
		write(`/etl/${path}`, bytes);
	}
	place(first);
	pak0.mount(FS, '/etl/etmain', 'pak0.pk3');
	write('/home/legacy/profiles/defaultprofile.dat', 'viewer');
	const writeHud = (text) => {
		if (text) {
			const [, version] = text.match(/"version"\s*:\s*(\d+)/) ?? [];
			write(`${HUDS}/hud_v${version}.dat`, text);
		}
	};
	writeHud(hud);

	const [width, height] = pixels(canvas, phone);
	const settings = {
		ttycon: 0,
		fs_basepath: '/etl',
		fs_homepath: '/home',
		fs_game: 'legacy',
		com_recommendedSet: 0,
		com_introplayed: 1,
		com_motd: 0,
		com_hunkMegs: phone ? 128 : 256,
		net_enabled: 0,
		cl_allowDownload: 0,
		sv_pure: 0,
		sv_etltv_delay: 0,
		sv_userInfoFloodProtect: 0,
		cg_autoAction: 0,
		demo_infoWindow: 0,
		demo_drawTimeScale: 0,
		r_mode: -1,
		r_customwidth: width,
		r_customheight: height,
		r_fullscreen: 0,
		r_allowResize: 0,
		r_ext_multisample: 0,
		r_fbo: 0,
		s_sdlDevSamps: sound.samples,
		s_mixahead: 0.1,
	};

	// run before the renderer starts, which is when some of its settings count
	const memory = createMemory([...Object.keys(settings), ...TEAM_CVARS, 'cg_altHud', 'cg_shoutcasterHud']);
	const writeConfig = (text) => write('/etl/legacy/etjs_defaults.cfg', `${text}\n${memory.config()}\n${phone ? PHONE_CONFIG : ''}`);
	writeConfig(config);
	memory.restore(FS);

	let closed = false;
	Module.etjsMouse = { x: 0, y: 0 };
	Module.etjsOnLeave = (reason) => {
		if (!closed) {
			closed = true;
			stopFeeds();
			Module._Sys_EmscriptenPause(1);
			sound.close();
			setTimeout(() => onError(new ViewerError(/CM_LoadMap: Couldn't load/.test(reason) ? 'map' : /has no snapshot/.test(reason) ? 'format' : 'engine', reason.replace(/\^./g, '').trim() || 'Playback stopped.')), 0);
		}
	};
	// what ends the engine without a word of its own: a trap, a part of pak0 that can't be read, the graphics taken away
	const stops = new AbortController();
	addEventListener('error', ({ error }) => {
		if (error instanceof WebAssembly.RuntimeError || /engine\/etl\.(js|wasm)/.test(error?.stack)) {
			Module.etjsOnLeave(error.message);
		}
	}, { signal: stops.signal });
	canvas.addEventListener('webglcontextlost', () => Module.etjsOnLeave('The browser took the graphics away.'), { signal: stops.signal });
	onLoading('map', ...downloads.stop());
	await painted();
	Module._Sys_EmscriptenPageInput();
	Module._Viewer_Pause(paused ? 1 : 0);
	Module.callMain([...Object.entries(settings).flatMap(([name, value]) => ['+set', name, String(value)]), ...(ofPlayer ? ['+demo', 'recording0.dm_84'] : ['+tv', 'demo', 'recording0'])]);

	const command = (text) => {
		const pointer = Module.stringToNewUTF8(text);
		Module._Sys_EmscriptenCommand(pointer);
		Module._free(pointer);
	};
	let keys = null;
	let target = null; // a jump the engine does not know of yet
	const state = () => {
		const now = JSON.parse(Module.UTF8ToString(Module._Viewer_State()));
		return { ...now, ...keys?.state(), active: Boolean(now.active) && target === null };
	};
	let jumping = false; // silent: the game's last moment of sound would play over and over
	let waiting = false; // for more of a recording that is still being written
	let watching = false;
	const onFrame = () => {
		if (!closed) {
			sound.frame();
			if (!watching && state().active) {
				watching = true;
				memory.watch(FS);
				renewBuffer(canvas);
			}
			if (jumping && state().active) {
				jumping = false;
				sound.setQuiet(state().paused || waiting);
			}
			if (Boolean(state().waiting) !== waiting) {
				waiting = !waiting;
				sound.setQuiet(waiting || jumping || state().paused);
			}
			requestAnimationFrame(onFrame);
		}
	};
	onFrame();
	for (const [key, does] of binds) {
		if (/^toggleconsole$/i.test(does) && /^[^\s"]+$/.test(key)) {
			command(`bind "${key}" toggleconsole`);
		}
	}
	const bound = createBinds(binds);
	const input = createConsole(canvas, Module, () => camera.stop());
	const camera = createCamera(canvas, Module, () => flying, bound);
	const players = () => Module.UTF8ToString(Module._Viewer_Players()).split('\n').filter(Boolean).map((line) => {
		const [, slot, team, name] = line.match(/^(\d+) (\d+) (.*)$/);
		return { slot: Number(slot), team: { 1: 'axis', 2: 'allies' }[team] ?? 'spectator', name };
	});
	let flying = false;
	const follow = (slot) => {
		flying = false;
		camera.release();
		Module._Viewer_Follow(slot);
	};
	let last = -1; // who was followed before the free camera
	const freeCamera = () => {
		last = flying ? last : state().wanted;
		flying = true;
		keys.inside();
		Module._Viewer_Follow(-1);
		if (!phone) {
			camera.capture(); // with the mouse taken, the page can't follow a finger
		}
	};
	/** The players as the HUD lists them: F1 to F6 are Axis, F7 to F12 Allies. */
	const bySide = (side) => players().filter(({ team }) => team === side).map(({ slot }) => slot);
	const listed = () => [...bySide('axis'), ...bySide('allies')];
	/** The next player who is not dead for good, or before this one for a step of -1; anybody if all are. */
	const next = (slot, step) => {
		const slots = listed();
		const at = slots.indexOf(slot);
		const others = slots.map((_, i) => slots[(at + (i + 1) * step + slots.length * 2) % slots.length]);
		if (others.length) {
			follow(others.find((other) => Module._Viewer_Alive(other)) ?? others[0]);
		}
	};
	const setPaused = (on) => {
		Module._Viewer_Pause(on ? 1 : 0);
		sound.setQuiet(on || jumping || waiting);
	};
	const seek = (ms) => {
		target = ms;
		jumping = true;
		sound.setQuiet(true);
		painted().then(() => {
			if (!closed && target === ms) { // the last of several
				target = null;
				if (newLook) {
					applyLook(newLook);
					newLook = null;
				}
				Module._Viewer_Seek(Math.round(ms));
			}
		});
	};
	const toggleCamera = () => {
		if (flying && listed().includes(last)) {
			follow(last);
		} else if (flying) {
			next(last, 1);
		} else {
			freeCamera();
		}
	};
	const followNearest = () => {
		const nearest = Module._Viewer_Nearest();
		if (nearest >= 0) {
			follow(nearest);
		}
	};
	keys = createDemoKeys(canvas, Module, command, state, bound, {
		togglePause: () => setPaused(!state().paused),
		skip(seconds) {
			const { active, time, length } = state();
			if (active) {
				seek(Math.min(length, Math.max(0, time + seconds * 1000)));
			}
		},
		followKey(number) {
			const slot = bySide(number > 6 ? 'allies' : 'axis')[(number - 1) % 6];
			if (slot !== undefined) {
				follow(slot);
			}
		},
		click() {
			if (!flying) {
				next(state().wanted, 1);
			} else if (!document.pointerLockElement) {
				camera.capture(); // Esc gave the mouse back
			} else {
				followNearest();
			}
		},
		toggleCamera,
		chat() {
			camera.stop();
			onChat();
		},
	});
	let nameTeams = createTeams(teams, command);
	const naming = setInterval(() => state().active && nameTeams(players()), 500);

	let ofMap = mapFiles.map(([path]) => path);
	/** Puts another recording in this one's place. The files go first: the engine reads the old ones until it restarts. */
	const change = (recording, paks, teams) => {
		feeds.forEach((feed) => feed !== recording && feed.close());
		for (const path of [demoPath(`recording${playing}`), ...ofMap]) {
			FS.unlink(`/etl/${path}`);
		}
		playing++;
		ofMap = paks.map(([path]) => path);
		for (const [path, data] of paks) {
			write(`/etl/${path}`, data);
		}
		place(recording);
		TEAM_CVARS.forEach((name) => command(`set ${name} ""`));
		nameTeams = createTeams(teams, command);
		target = null;
		jumping = true;
		setPaused(false);
		const name = Module.stringToNewUTF8(`recording${playing}`);
		Module._Viewer_Play(name);
		Module._free(name);
	};

	let ofLook = cvarsIn(config);
	let newLook = null; // for the next jump
	/** Another config and HUD file. The renderer and the HUD read theirs as a map loads, which a jump does. */
	const setLook = (look) => {
		const { active, time } = state();
		newLook = look;
		seek(active ? time : (target ?? 0));
	};
	/** Right before the jump: the game would look for the new HUD among the old ones. */
	const applyLook = (look) => {
		memory.pause(FS);
		watching = false;
		// the game's own copies in another version too
		for (const name of FS.analyzePath(HUDS).exists ? FS.readdir(HUDS) : []) {
			if (name.endsWith('.dat')) {
				FS.unlink(`${HUDS}/${name}`);
			}
		}
		writeHud(look.hud);
		writeConfig(look.config);
		ofLook.forEach((name) => command(`reset ${name}`));
		ofLook = cvarsIn(look.config);
		command('exec etjs_defaults.cfg');
	};

	let timer = 0;
	const resize = () => {
		clearTimeout(timer);
		timer = setTimeout(() => !closed && Module._Sys_EmscriptenResize(...pixels(canvas, phone)), 300);
	};
	const observer = new ResizeObserver(resize);
	observer.observe(canvas);

	return {
		/** { active, time, length, slot, wanted, paused, ended, live, waiting, speed, console, scores, wallhack }, times in ms from the start. */
		state,
		/** [{ slot, team, name }], names with their colour codes; team is 'axis', 'allies' or 'spectator'. */
		players,
		play: () => setPaused(false),
		pause: () => setPaused(true),
		seek,
		/**
		 * Downloads another ETLTV recording while this one plays on. What it gives
		 * plays it, in place of this one: keep it, and call it once.
		 */
		async prepare({ recording: next, live: nextLive, map: nextMap, teams: nextTeams = [] }, onProgress = () => {}) {
			if (ofPlayer || isPlayersDemo(next)) {
				throw new ViewerError('format', "A player's demo is played alone.");
			}
			const more = createDownloads(onProgress);
			let found = '';
			const { about, paks, demo } = gather({ recording: next, live: nextLive, map: nextMap }, more, (name) => { found = name; });
			try {
				const [recording, files] = await Promise.all([
					demo,
					paks,
					about.then(blocks).then((list) => pak0.add(list, more.onBytes, more.onSize)).catch((e) => {
						throw e instanceof ViewerError ? e : new ViewerError('files', e.message);
					}),
				]);
				return async () => {
					onMap(found);
					onLoading('map', ...more.stop());
					await painted();
					if (!closed) {
						change(recording, files, nextTeams);
					}
				};
			} catch (error) {
				more.stop();
				demo.then((recording) => recording.close?.(), () => {}); // a feed goes on by itself
				throw error;
			}
		},
		setSpeed: (speed) => Module._Viewer_Speed(speed),
		/** At most so many pictures a second, 0 for as many as the screen shows. */
		setMaxFps: (fps) => Module._Sys_EmscriptenMaxFps(fps),
		setVolume: sound.setVolume,
		/** One of the hud file's by its name, or one of the game's by its number. Not the shoutcaster's. */
		setHud: (name) => command(`cg_altHud "${name.replaceAll('"', '')}"`),
		/** { config, hud }, in place of those it began with. The map loads again, as for a jump. */
		setLook,
		follow,
		/** Fly from where the view is. Call it from a click or key: it takes the mouse until Esc. */
		freeCamera,
		/** In, and back to the player followed before. */
		toggleCamera,
		followNearest,
		/** The next player as the HUD lists them, or the one before with -1. The wounded count, the gibbed don't. */
		followNext: (step) => next(state().wanted, step),
		/** Moves the free camera until told otherwise: each -1 to 1, 1 as fast as a key. */
		fly: (forward, right, up) => Module._Viewer_Stick(forward, right, up),
		/** Turns the free camera by degrees to the right and down. */
		turn: (right, down) => Module._Viewer_Turn(-right, down),
		toggleScores: keys.toggleScores,
		toggleWallhack: keys.toggleWallhack,
		/** The game's console, for cvars such as sensitivity. Its key works by itself. */
		toggleConsole() {
			camera.stop();
			Module._Viewer_ToggleConsole();
		},
		/** For tests, and to record maps/*.json. */
		debug: { command, alive: (slot) => Boolean(Module._Viewer_Alive(slot)), stats: () => JSON.parse(Module.UTF8ToString(Module._Sys_EmscriptenStats())), pak0 },
		close() {
			closed = true;
			stops.abort();
			stopFeeds();
			clearInterval(naming);
			memory.pause(FS);
			observer.disconnect();
			input.close();
			camera.close();
			keys.close();
			Module._Sys_EmscriptenPause(1);
			sound.close();
		},
	};
}

/** Loading a map holds the page: let it show what it has to say first. */
const painted = () => new Promise((resolve) => {
	const timer = setTimeout(resolve, document.hidden ? 200 : 2000); // a hidden tab draws nothing
	// the second picture: the page may take one to put it there
	requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
		clearTimeout(timer);
		resolve();
	}, 0)));
});

/**
 * Has the browser make the canvas's buffer anew, at the size it has. Firefox on
 * Windows with a Radeon, started in a maximized 4K window, showed the HUD and
 * nothing of the scene until the canvas changed size. The next frame draws all of
 * it again.
 */
function renewBuffer(canvas) {
	const { width } = canvas;
	canvas.width = 1;
	canvas.width = width;
}

function pixels(canvas, phone) {
	const { clientWidth: width, clientHeight: height } = canvas;
	let ratio = globalThis.devicePixelRatio || 1;
	if (phone) {
		// the least the engine takes, without a change of shape
		ratio = Math.max(Math.min(ratio, Math.sqrt(PHONE_PIXELS / (width * height))), 640 / width, 480 / height);
	}
	return [Math.max(640, Math.floor(width * ratio)), Math.max(480, Math.floor(height * ratio))];
}

/** Browser keys by the names bind uses. The others are named by what they type. */
const KEYS = {
	Tab: 'TAB', Enter: 'ENTER', Escape: 'ESCAPE', Space: 'SPACE', Backspace: 'BACKSPACE', CapsLock: 'CAPSLOCK',
	ArrowUp: 'UPARROW', ArrowDown: 'DOWNARROW', ArrowLeft: 'LEFTARROW', ArrowRight: 'RIGHTARROW',
	Insert: 'INS', Delete: 'DEL', PageUp: 'PGUP', PageDown: 'PGDN', Home: 'HOME', End: 'END', Pause: 'PAUSE',
	ShiftLeft: 'LEFTSHIFT', ShiftRight: 'RIGHTSHIFT', ControlLeft: 'LEFTCTRL', ControlRight: 'RIGHTCTRL', AltLeft: 'LEFTALT', AltRight: 'RIGHTALT',
	Numpad0: 'KP_INS', Numpad1: 'KP_END', Numpad2: 'KP_DOWNARROW', Numpad3: 'KP_PGDN', Numpad4: 'KP_LEFTARROW', Numpad5: 'KP_5', Numpad6: 'KP_RIGHTARROW',
	Numpad7: 'KP_HOME', Numpad8: 'KP_UPARROW', Numpad9: 'KP_PGUP', NumpadEnter: 'KP_ENTER', NumpadDecimal: 'KP_DEL', NumpadDivide: 'KP_SLASH',
	NumpadSubtract: 'KP_MINUS', NumpadAdd: 'KP_PLUS', NumpadMultiply: 'KP_STAR',
	Backquote: '`', // where the console key is, whatever the layout types there
};
const BUTTONS = { 1: 'MOUSE3', 3: 'MOUSE4', 4: 'MOUSE5' };
const nameOf = (event) => KEYS[event.code] ?? (/^F\d+$/.test(event.code) ? event.code : event.key.length === 1 ? event.key.toLowerCase() : '');

/** What the player's own binds have on a key or mouse button, if anything. */
function createBinds(binds) {
	const commands = new Map(binds.map(([key, does]) => [key.toUpperCase().replace(/^SHIFT$/, 'LEFTSHIFT'), does.toLowerCase()]));
	return (event) => commands.get((event.type.startsWith('mouse') ? { ...BUTTONS, 2: 'MOUSE2' }[event.button] ?? '' : nameOf(event)).toUpperCase());
}

/** Opens the game's console on its key, and gives it the keyboard while it is open. */
function createConsole(canvas, Module, onKey) {
	const send = (name, down, character = 0) => {
		const pointer = Module.stringToNewUTF8(name);
		const taken = Module._Viewer_Key(pointer, down ? 1 : 0, character);
		Module._free(pointer);
		return Boolean(taken);
	};
	const isOpen = () => send('', false);
	const take = (event) => {
		event.preventDefault();
		event.stopImmediatePropagation(); // the page and the free camera
	};
	const typed = (event) => (event.key.length === 1 && (!event.ctrlKey || event.getModifierState('AltGraph')) && !event.metaKey ? event.key.codePointAt(0) : 0);

	const listeners = new AbortController();
	const on = (target, type, listener) => target.addEventListener(type, listener, { signal: listeners.signal, capture: true, passive: false });
	on(window, 'keydown', (event) => {
		if (event.target.matches?.('input:not([type=range]), textarea, [contenteditable]')) {
			return;
		}
		if ((event.ctrlKey || event.metaKey) && event.key.length === 1 && !typed(event)) {
			if (isOpen()) {
				event.stopImmediatePropagation(); // the browser's own: copy, paste, reload
			}
			return;
		}
		if (event.repeat && event.code === 'Backquote') {
			take(event);
		} else if (send(nameOf(event), true, event.key === 'Backspace' ? 8 : typed(event))) {
			onKey();
			take(event);
		}
	});
	on(window, 'keyup', (event) => send(nameOf(event), false));
	on(canvas, 'mousedown', (event) => BUTTONS[event.button] && send(BUTTONS[event.button], true) && take(event));
	on(canvas, 'mouseup', (event) => BUTTONS[event.button] && send(BUTTONS[event.button], false));
	on(canvas, 'wheel', (event) => {
		const name = event.deltaY < 0 ? 'MWHEELUP' : 'MWHEELDOWN';
		if (event.deltaY && isOpen()) {
			send(name, true);
			send(name, false);
			take(event);
		}
	});
	on(window, 'paste', (event) => {
		if (isOpen()) {
			[...event.clipboardData.getData('text').split('\n')[0].slice(0, 200)].forEach((c) => send('', true, c.codePointAt(0)));
			take(event);
		}
	});
	return { close: () => listeners.abort() };
}

// the FLY_ bits in cl_viewer.c
const FLY = {
	KeyW: 1, KeyS: 2, KeyA: 4, KeyD: 8, Space: 16, KeyC: 32, ShiftLeft: 64,
	ArrowUp: 1, ArrowDown: 2, ArrowLeft: 4, ArrowRight: 8,
};
const MOVES = { '+forward': 1, '+back': 2, '+moveleft': 4, '+moveright': 8, '+moveup': 16, '+movedown': 32, '+sprint': 64 };
const LOCK_AGAIN_MS = 1300; // Chrome refuses the mouse for that long after Esc

const REFOCUS_MS = 100; // a press this soon after the window got the focus is what gave it
const TURN = 4; // degrees and map units per key press, as in the game's demo viewer


/**
 * The keys of the game's own demo viewer: wheel and number pad for the speed,
 * Enter for the view from outside, Tab for the scores; and of its shoutcaster
 * view: F1 to F12 as the HUD numbers the players, a click for the next one (in
 * the free camera, the nearest), F (its use key) or Enter on the number pad for
 * the free camera and back; X for players through walls; and T, the chat's, for
 * whatever the page does with it. A key the player bound to one of these, or to
 * one of the game's demo commands, does that instead.
 */
function createDemoKeys(canvas, Module, command, state, bound, { followKey, click, toggleCamera, togglePause, skip, chat }) {
	const outside = { on: false, angle: 0, range: 80 };
	let scores = ''; // the key that shows them
	const faster = (by) => {
		const { speed } = state();
		Module._Viewer_Speed(Math.min(16, Math.max(0.1, Math.round((speed + by) * 10) / 10)));
	};
	const look = (change) => {
		Object.assign(outside, change);
		Module._Viewer_Outside(outside.on ? 1 : 0, outside.angle, outside.range);
	};
	const showScores = (key) => {
		if (Boolean(scores) !== Boolean(key)) {
			command(`${key ? '+' : '-'}scores`);
		}
		scores = key;
	};
	const toggleOutside = () => state().wanted >= 0 && look({ on: !outside.on });
	let wallhack = false;
	const toggleWallhack = () => {
		wallhack = !wallhack;
		command(`set r_wallhack ${wallhack ? 1 : 0}`);
	};
	const actionOf = (does, code) => {
		const [name, value] = does.split(' ');
		return {
			'+scores': () => showScores(code),
			'+activate': toggleCamera,
			freecam: toggleCamera,
			messagemode: chat,
			messagemode2: chat,
			messagemode3: chat,
			pausedemo: togglePause,
			rewind: () => skip(-value),
			fastforward: () => skip(Number(value)),
			timescale: () => Module._Viewer_Speed(Math.min(16, Math.max(0.1, Number(value)))),
		}[name];
	};
	const actions = {
		Numpad2: () => faster(state().speed > 1.1 ? -1 : -0.1),
		Numpad4: () => faster(-0.1),
		Numpad8: () => faster(1),
		Numpad6: () => faster(0.1),
		Numpad5: () => Module._Viewer_Speed(1),
		Enter: toggleOutside,
		Tab: () => showScores('Tab'),
		KeyF: toggleCamera,
		KeyX: toggleWallhack,
		KeyT: chat,
		NumpadEnter: toggleCamera,
		...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, () => followKey(i + 1)])),
	};
	const turns = {
		ArrowLeft: () => look({ angle: (outside.angle + TURN) % 360 }),
		ArrowRight: () => look({ angle: (outside.angle + 360 - TURN) % 360 }),
		ArrowUp: () => look({ range: Math.max(TURN, outside.range - TURN) }),
		ArrowDown: () => look({ range: Math.min(480, outside.range + TURN) }),
	};

	const listeners = new AbortController();
	const on = (target, type, listener) => target.addEventListener(type, listener, { signal: listeners.signal, capture: true, passive: false });
	on(window, 'keydown', (event) => {
		const turning = outside.on && state().wanted >= 0 && turns[event.code];
		const does = bound(event);
		const action = turning || (does ? actionOf(does, event.code) : actions[event.code]);
		// these belong to a control that has the focus
		const taken = /^(Tab|Enter|Space|Arrow.+)$/.test(event.code) ? 'button, a, input, select, textarea, [contenteditable]' : 'input:not([type=range]), textarea, [contenteditable]';
		if (!action || event.ctrlKey || event.altKey || event.metaKey || event.target.closest?.(taken)) {
			return;
		}
		event.preventDefault();
		event.stopImmediatePropagation();
		if (turning || !event.repeat || /^Numpad[2468]$/.test(event.code)) {
			action();
		}
	});
	on(window, 'keyup', (event) => event.code === scores && showScores(''));
	on(window, 'blur', (event) => event.target === window && showScores('')); // not a button's
	// the click that brings the window back is for that alone; some systems focus it only after the press
	let focusedAt = 0;
	let returning = false;
	on(window, 'focus', (event) => {
		if (event.target === window) {
			focusedAt = performance.now();
		}
	});
	on(window, 'pointerdown', (event) => {
		returning = event.pointerType === 'mouse' && (!document.hasFocus() || performance.now() - focusedAt < REFOCUS_MS);
	});
	on(canvas, 'mousedown', (event) => {
		if (returning) {
			return;
		}
		const action = actionOf(bound(event) ?? '', `Mouse${event.button}`);
		if (action) {
			event.preventDefault();
			action();
		}
	});
	on(window, 'mouseup', (event) => `Mouse${event.button}` === scores && showScores(''));
	on(canvas, 'contextmenu', (event) => bound({ type: 'mouse', button: 2 }) && event.preventDefault());
	on(canvas, 'click', (event) => event.button === 0 && !returning && click()); // Chrome sends the others too while it has the mouse
	let turned = 0; // a touchpad sends many small ones for a notch
	on(canvas, 'wheel', (event) => {
		if (event.ctrlKey) {
			return; // the browser's zoom
		}
		event.preventDefault();
		turned += event.deltaMode ? Math.sign(event.deltaY) * 50 : event.deltaY;
		if (Math.abs(turned) >= 50) {
			faster(turned < 0 ? 0.1 : -0.1);
			turned = 0;
		}
	});
	return {
		inside: () => look({ on: false }),
		toggleScores: () => showScores(scores ? '' : 'page'),
		toggleWallhack,
		state: () => ({ scores: Boolean(scores), wallhack }),
		close: () => listeners.abort(),
	};
}

/** Mouse and keys for the free camera. It turns only while the browser has given us the mouse. */
function createCamera(canvas, Module, isFlying, bound) {
	const held = new Map();
	const has = () => document.pointerLockElement === canvas;
	const tell = () => Module._Viewer_Fly([...held.values()].reduce((bits, bit) => bits | bit, 0));
	const letGo = () => {
		held.clear();
		tell();
	};
	let again = 0;
	let raw = { unadjustedMovement: true }; // as the game reads it, for a sensitivity to mean the same
	const lock = () => Promise.resolve(canvas.requestPointerLock?.(raw)).catch((error) => { // phones have none; some tell only by the event below
		if (raw && error?.name === 'NotSupportedError') {
			raw = undefined;
			return lock();
		}
	});
	const capture = () => {
		again = Date.now() + LOCK_AGAIN_MS;
		if (!has()) {
			lock();
		}
	};
	const listeners = new AbortController();
	const on = (target, type, listener) => target.addEventListener(type, listener, { signal: listeners.signal, capture: true });
	on(document, 'pointerlockerror', () => {
		if (Date.now() < again) {
			setTimeout(() => isFlying() && !has() && lock(), again - Date.now());
		}
	});
	on(window, 'blur', letGo);
	on(document, 'mousemove', (event) => {
		if (has()) {
			Module.etjsMouse.x += event.movementX;
			Module.etjsMouse.y += event.movementY;
		}
	});
	on(window, 'keydown', (event) => {
		const does = bound(event);
		const bit = does ? MOVES[does] : FLY[event.code];
		if (isFlying() && bit && !event.ctrlKey && !event.altKey && !event.metaKey && !event.target.closest?.('input:not([type=range]), textarea, [contenteditable]')) {
			event.preventDefault();
			event.stopPropagation(); // Space and the arrows mean something else on the page
			held.set(event.code, bit);
			tell();
		}
	});
	on(document, 'mousedown', (event) => {
		const bit = MOVES[bound(event)];
		if (has() && bit) {
			event.preventDefault();
			held.set(`Mouse${event.button}`, bit);
			tell();
		}
	});
	on(document, 'mouseup', (event) => held.delete(`Mouse${event.button}`) && tell());
	on(window, 'keyup', (event) => held.delete(event.code) && tell());
	return {
		stop: letGo,
		capture,
		release() {
			letGo();
			if (has()) {
				document.exitPointerLock();
			}
		},
		close() {
			letGo();
			listeners.abort();
			if (has()) {
				document.exitPointerLock();
			}
		},
	};
}
