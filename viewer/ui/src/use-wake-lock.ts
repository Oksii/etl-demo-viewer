import { useEffect } from 'react';

/** Keeps the screen on, which nobody touches while they watch. */
export function useWakeLock(on: boolean) {
	useEffect(() => {
		if (!on || !('wakeLock' in navigator)) return;
		let gone = false;
		let lock: WakeLockSentinel | undefined;
		// The browser takes it back whenever the page is out of sight.
		const ask = () => {
			if (document.visibilityState !== 'visible') return;
			navigator.wakeLock.request('screen').then(
				(got) => {
					if (gone) void got.release();
					else lock = got;
				},
				() => {}, // the battery is low
			);
		};
		ask();
		document.addEventListener('visibilitychange', ask);
		return () => {
			gone = true;
			document.removeEventListener('visibilitychange', ask);
			void lock?.release();
		};
	}, [on]);
}
