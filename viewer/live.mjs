// Feeds recordings as if they were being written now, to try the player with live matches: live.mjs <recording> ...
// Serves a page at http://127.0.0.1:8086/ that plays them one after another, FROM seconds into the first (300).
// BASE=<url of the player's folder>, on a server that has the game's files in /files/. check-live.mjs uses it too.

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const PER_SECOND = 20; // the server records about that many messages
const TICK_MS = 250;

/**
 * A recording that grows by its messages at the speed they were recorded, cut anywhere.
 * from: seconds of it there are at first; until: seconds after which it ends, all of it if not given.
 */
export async function createLive(path, { from = 0, until = Infinity } = {}) {
	const source = await readFile(path);
	const ends = []; // of its messages
	for (let at = 0; at + 8 <= source.length && source.readInt32LE(at + 4) >= 0 && ends.length < until * PER_SECOND;) {
		at += 8 + source.readInt32LE(at + 4);
		ends.push(at);
	}
	const bytes = Buffer.concat([source.subarray(0, ends.at(-1)), Buffer.alloc(8, 0xff)]);
	let written = from * PER_SECOND;
	let size = 0;
	let dropped = false;
	const grow = () => {
		if (dropped) {
			return;
		}
		written += (PER_SECOND * TICK_MS) / 1000;
		const whole = ends[Math.floor(written) - 1];
		size = whole === undefined ? bytes.length : Math.max(size, whole + Math.floor(Math.random() * 400)); // a part of the next one, too
		size = Math.min(size, bytes.length);
		if (size === bytes.length) {
			clearInterval(timer);
		}
	};
	const timer = setInterval(grow, TICK_MS);
	grow();
	return {
		/** Nothing new comes, and no answer either, until it is false again. The match goes on meanwhile. */
		drop(on) {
			dropped = on;
		},
		get over() {
			return size === bytes.length;
		},
		answer(request, response) {
			const first = Number(request.headers.range?.match(/^bytes=(\d+)-$/)?.[1] ?? 0);
			if (dropped) {
				request.socket.destroy();
			} else if (first >= size) {
				response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
			} else {
				const part = bytes.subarray(first, size);
				response.writeHead(request.headers.range ? 206 : 200, { 'Content-Length': part.length, 'Content-Range': `bytes ${first}-${size - 1}/${size}` }).end(part);
			}
		},
	};
}

/** Serves them at /live/<name>.tv_84, `pages` at their paths, and the rest from the server that has the player. */
export function serve(port, base, lives, pages = {}) {
	return createServer(async (request, response) => {
		const live = lives.get(request.url.match(/^\/live\/([\w.-]+)\.tv_84$/)?.[1]);
		if (live) {
			live.answer(request, response);
		} else if (pages[request.url]) {
			response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(pages[request.url]());
		} else {
			const { range } = request.headers;
			const from = await fetch(new URL(request.url, base), { method: request.method, headers: range ? { range } : {} });
			response.writeHead(from.status, Object.fromEntries(['content-type', 'content-length', 'content-range', 'last-modified'].flatMap((name) => (from.headers.has(name) ? [[name, from.headers.get(name)]] : []))));
			response.end(Buffer.from(await from.arrayBuffer()));
		}
	}).listen(port, '127.0.0.1');
}

const page = (player) => `<!DOCTYPE html><title>Live</title><style>html, body { height: 100%; margin: 0; background: #000; font-family: sans-serif }</style><script type="module">
	import { mountPlayer } from '${player}player.js';
	const now = async () => {
		const { maps, more } = await (await fetch('/match')).json();
		return [maps.map((map, i) => ({ recording: '/live/' + map + '.tv_84', live: true, label: 'Map ' + (i + 1) })), more];
	};
	const [playlist, more] = await now();
	const player = mountPlayer(document.body, { playlist, more, start: { item: playlist.length - 1 }, paksUrl: '/files/', mapsUrl: '/files/' });
	setInterval(async () => player.setPlaylist(...await now()), 3000);
</script>`;

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const base = new URL(process.env.BASE ?? 'http://127.0.0.1:8080/v/');
	const paths = process.argv.slice(2);
	const lives = new Map();
	for (const [i, path] of paths.entries()) {
		const live = await createLive(path, { from: i ? 5 : Number(process.env.FROM ?? 300) });
		lives.set(String(i), live);
		if (!i) {
			serve(8086, base, lives, {
				'/': () => page(base.pathname),
				'/match': () => JSON.stringify({ maps: [...lives.keys()], more: lives.size < paths.length }),
			});
		}
		console.log(`map ${i + 1}: ${path}`);
		while (!live.over) {
			await new Promise((r) => setTimeout(r, 1000));
		}
		await new Promise((r) => setTimeout(r, 20_000)); // the teams get ready for the next
	}
	console.log('the match is over');
}
