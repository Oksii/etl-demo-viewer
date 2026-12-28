// A pak of which only parts are downloaded. pak0 has 228 MB, a map uses less
// than half: the unmodified file stays on its server and is read with HTTP range
// requests, in blocks. The blocks a map is known to need come first (maps/*.json).
// The engine reads a block missing from that list while the picture waits.

import { load, save } from './store.js';

const BLOCK = 256 * 1024;
const PARALLEL = 8;
const PER_REQUEST = 16; // 4 MB

export async function openPak(url, size, blocks, onBytes, onSize) {
	const have = new Map();
	const last = Math.floor((size - 1) / BLOCK);
	const key = (block) => `${url}#${BLOCK}:${block}`;
	const lengthOf = (block) => Math.min(BLOCK, size - block * BLOCK);

	/** Downloads the blocks there are not yet. */
	const add = async (blocks, onBytes, onSize) => {
		const wanted = [...new Set(blocks)].filter((block) => block >= 0 && block <= last && !have.has(block)).sort((a, b) => a - b);
		const kept = await load(wanted.map(key));
		wanted.forEach((block, i) => {
			if (kept[i]?.length === lengthOf(block)) {
				have.set(block, kept[i]);
			}
		});

		const requests = [];
		for (const block of wanted.filter((b) => !have.has(b))) {
			const run = requests.at(-1);
			if (run && run.at(-1) === block - 1 && run.length < PER_REQUEST) {
				run.push(block);
			} else {
				requests.push([block]);
			}
		}
		onSize(requests.flat().reduce((sum, block) => sum + lengthOf(block), 0));

		const get = async (run) => {
			const start = run[0] * BLOCK;
			const end = start + run.reduce((sum, block) => sum + lengthOf(block), 0);
			const response = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
			if (response.status !== 206) {
				throw new Error(`${url}: HTTP ${response.status}`);
			}
			const bytes = new Uint8Array(await response.arrayBuffer());
			if (bytes.length !== end - start) {
				throw new Error(`${url}: got ${bytes.length} of ${end - start} bytes`);
			}
			onBytes(bytes.length);
			return run.map((block) => [block, bytes.slice(block * BLOCK - start, block * BLOCK - start + lengthOf(block))]);
		};
		await Promise.all(Array.from({ length: PARALLEL }, async () => {
			for (let run; (run = requests.shift());) {
				const parts = await get(run).catch(() => get(run)); // once more
				parts.forEach(([block, bytes]) => have.set(block, bytes));
				save(parts.map(([block, bytes]) => [key(block), bytes]));
			}
		}));
	};
	// the list of files at the end is always needed
	await add([...blocks, last - 1, last], onBytes, onSize);

	const used = new Set();
	const missed = [];
	const read = (block) => {
		used.add(block);
		let bytes = have.get(block);
		if (!bytes) {
			const start = block * BLOCK;
			const get = () => {
				const request = new XMLHttpRequest();
				request.open('GET', url, false);
				request.setRequestHeader('Range', `bytes=${start}-${start + lengthOf(block) - 1}`);
				request.overrideMimeType('text/plain; charset=x-user-defined'); // the only way to bytes without waiting
				try {
					request.send();
				} catch {
					return null; // no answer
				}
				return request.status === 206 ? request : null;
			};
			const request = get() ?? get() ?? get(); // the engine can't go on without it
			if (!request) {
				throw new Error(`${url}: no answer for block ${block}`);
			}
			bytes = Uint8Array.from(request.responseText, (c) => c.charCodeAt(0) & 255);
			missed.push(block);
			have.set(block, bytes);
			save([[key(block), bytes]]);
		}
		return bytes;
	};

	return {
		add,
		/** Blocks the engine read, and those that were not on the list. */
		used: () => [...used].sort((a, b) => a - b),
		missed: () => missed,
		mount(FS, folder, name) {
			const node = FS.createFile(folder, name, {}, true, false);
			Object.defineProperty(node, 'usedBytes', { get: () => size, set() {} });
			node.stream_ops = {
				...node.stream_ops,
				read(stream, buffer, offset, length, position) {
					const end = Math.min(position + length, size);
					for (let at = position; at < end;) {
						const block = Math.floor(at / BLOCK);
						const from = at - block * BLOCK;
						const part = read(block).subarray(from, from + end - at);
						buffer.set(part, offset + at - position);
						at += part.length;
					}
					return Math.max(0, end - position);
				},
			};
		},
	};
}
