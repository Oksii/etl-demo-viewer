// Follows a recording that is still being written.
//
// It asks for what is behind the bytes it has, with a range request every two
// seconds, and passes on whole messages only: the file may grow by any number of
// bytes. The recording is over at its own end mark, or once it is gone.

const ASK_MS = 2000;
/** Messages it takes to begin: ten seconds, to have some in hand when they come late. */
const BEGIN = 200;
const HEADER = 8; // a message is its number and its length, both int32, and then its bytes

/** Where the last whole message ends, how many there are, and whether the end mark comes after them. */
function measure(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	let end = 0;
	let messages = 0;
	while (end + HEADER <= bytes.length) {
		const size = view.getInt32(end + 4, true);
		if (size < 0) {
			return { end: end + HEADER, messages, over: true };
		}
		if (end + HEADER + size > bytes.length) {
			break;
		}
		end += HEADER + size;
		messages++;
	}
	return { end, messages, over: false };
}

/**
 * @param url of the recording
 * @param first what there was of it to begin with
 */
export function createFeed(url, first) {
	let have = first.length;
	let rest = first; // not passed on yet
	let over = false;
	let closed = false;
	let sink = null;
	let timer = 0;
	let begin;
	const begun = new Promise((resolve) => { begin = resolve; });

	/** Passes on the whole messages there are. */
	const pass = () => {
		const found = measure(rest);
		over ||= found.over;
		if (sink) {
			const whole = rest.subarray(0, found.end);
			rest = rest.slice(found.end);
			sink(whole, !over);
		} else if (found.messages >= BEGIN || over) {
			begin();
		}
	};
	const ask = async () => {
		const response = await fetch(url, { headers: { Range: `bytes=${have}-` }, cache: 'no-store' }).catch(() => null);
		if (response?.status === 404 || response?.status === 410) {
			over = true;
		} else if (response?.status === 206) {
			const more = await response.arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null); // null: cut off, and asked for again
			if (more) {
				have += more.length;
				const all = new Uint8Array(rest.length + more.length);
				all.set(rest);
				all.set(more, rest.length);
				rest = all;
			}
		}
		if (!closed) {
			pass();
			next();
		}
	};
	const next = () => {
		if (!over) {
			timer = setTimeout(ask, ASK_MS);
		}
	};
	pass();
	next();

	return {
		/** Once there is enough to play. */
		begun,
		/** What there is, to read about it. */
		peek: () => rest,
		/** Gives what there is, and from now on calls onMore(bytes, live) with what comes. */
		take(onMore) {
			const { end } = measure(rest);
			const whole = rest.slice(0, end);
			rest = rest.slice(end);
			sink = onMore;
			return { bytes: whole, live: !over };
		},
		close() {
			closed = true;
			clearTimeout(timer);
		},
	};
}
