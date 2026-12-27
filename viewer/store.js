// Game files kept in the browser (IndexedDB), so a second visit downloads only
// the recording. Without storage (private windows) everything still works.

const NAME = 'etl-viewer';

function open() {
	return new Promise((resolve) => {
		let request;
		try {
			request = indexedDB.open(NAME, 1);
		} catch {
			resolve(null);
			return;
		}
		request.onupgradeneeded = () => request.result.createObjectStore('files');
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => resolve(null);
	});
}

const database = open();

/** The values of these keys, undefined where there is none. */
export async function load(keys) {
	const db = await database;
	if (!db) {
		return keys.map(() => undefined);
	}
	let store;
	try {
		store = db.transaction('files').objectStore('files');
	} catch { // the browser closed it: its data was cleared, or the disk is full
		return keys.map(() => undefined);
	}
	return Promise.all(keys.map((key) => new Promise((resolve) => {
		const request = store.get(key);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => resolve(undefined);
	})));
}

/** Keep these [key, value] pairs. A full disk is no reason to stop. */
export async function save(entries) {
	const db = await database;
	if (!db || !entries.length) {
		return;
	}
	await new Promise((resolve) => {
		let transaction;
		try {
			transaction = db.transaction('files', 'readwrite');
		} catch {
			resolve();
			return;
		}
		const store = transaction.objectStore('files');
		for (const [key, value] of entries) {
			store.put(value, key);
		}
		transaction.oncomplete = resolve;
		transaction.onerror = resolve;
		transaction.onabort = resolve;
	});
}
