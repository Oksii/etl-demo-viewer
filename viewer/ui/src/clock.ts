import { useEffect, useState } from 'react';

/** Where playback is, outside React: it moves every frame. */
export type Clock = {
	now: () => number;
	set: (ms: number) => void;
	subscribe: (listener: () => void) => () => void;
};

export function createClock(): Clock {
	let ms = 0;
	const listeners = new Set<() => void>();
	return {
		now: () => ms,
		set: (next) => {
			if (next === ms) return;
			ms = next;
			for (const listener of listeners) listener();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}

/** The clock's time, read at most every `everyMs`. */
export function useClock(clock: Clock, everyMs: number): number {
	const [ms, setMs] = useState(clock.now);
	useEffect(() => {
		let last = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const read = () => {
			timer = undefined;
			last = performance.now();
			setMs(clock.now());
		};
		const onChange = () => {
			const wait = last + everyMs - performance.now();
			if (wait <= 0) read();
			else timer ??= setTimeout(read, wait);
		};
		onChange();
		const unsubscribe = clock.subscribe(onChange);
		return () => {
			unsubscribe();
			clearTimeout(timer);
		};
	}, [clock, everyMs]);
	return ms;
}

export function formatMmss(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
