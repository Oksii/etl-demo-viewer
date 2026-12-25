// What someone changed and typed in the game's console, kept for their next
// visit. Only their own changes are kept, so new defaults still reach them.

const KEY = 'etl-viewer-console';
const CONFIG = '/home/legacy/profiles/viewer/etconfig.cfg'; // the game writes it whenever a setting changes
const HISTORY = '/home/etl-history';

const read = (FS, path) => (FS.analyzePath(path).exists ? FS.readFile(path, { encoding: 'utf8' }) : '');

/** 'seta <cvar>' or 'bind <key>' => the whole line */
const settings = (text) => new Map([...text.matchAll(/^(seta \S+|bind \S+) .*$/gm)].map(([line, name]) => [name.toLowerCase(), line]));

/** @param {string[]} ours cvars the viewer sets itself */
export function createMemory(ours) {
	const skipped = new Set(ours.map((name) => `seta ${name}`.toLowerCase()));
	let kept = { changes: {}, history: '' };
	try {
		kept = { ...kept, ...JSON.parse(localStorage.getItem(KEY)) };
	} catch {
		// no storage, or not ours: start afresh
	}
	let before = null;
	let last = '';
	let timer = 0;

	const save = (FS) => {
		const config = read(FS, CONFIG);
		const history = read(FS, HISTORY);
		if (config + history === last) {
			return;
		}
		last = config + history;
		const now = settings(config);
		for (const [name, line] of now) {
			if (before.get(name) !== line && !skipped.has(name)) {
				kept.changes[name] = line;
			}
		}
		for (const name of before.keys()) {
			if (name.startsWith('bind ') && !now.has(name)) {
				kept.changes[name] = `un${name}`;
			}
		}
		before = now;
		kept.history = history;
		try {
			localStorage.setItem(KEY, JSON.stringify(kept));
		} catch {
			// a private window: it lasts as long as the page
		}
	};
	return {
		config: () => Object.entries(kept.changes).filter(([name]) => !skipped.has(name)).map(([, line]) => line).join('\n'),
		restore(FS) {
			if (kept.history) {
				FS.writeFile(HISTORY, kept.history);
			}
		},
		/** Call it once the match plays: what the game changes by itself while it starts isn't the viewer's. */
		watch(FS) {
			before = settings(read(FS, CONFIG));
			timer = setInterval(() => save(FS), 1000);
		},
		/** Until the next watch: what is set meanwhile isn't the viewer's either. */
		pause(FS) {
			clearInterval(timer);
			if (before) {
				save(FS);
			}
			before = null;
		},
	};
}
