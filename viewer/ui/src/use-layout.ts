import { useCallback, useSyncExternalStore } from 'react';

/**
 * Used with a finger, or with no more room than a phone has. A page that moves
 * the player into a corner makes it that small for a mouse, too.
 */
export const touchQuery = (movable: boolean) =>
	movable ? '(pointer: coarse)' : '(pointer: coarse), (max-width: 767px)';

function useMediaQuery(query: string): boolean {
	const subscribe = useCallback(
		(onChange: () => void) => {
			const media = window.matchMedia(query);
			media.addEventListener('change', onChange);
			return () => media.removeEventListener('change', onChange);
		},
		[query],
	);
	return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/**
 * `desk` has its bar over the picture and works with a mouse. By touch, a phone
 * held sideways has the picture over its whole screen, one held upright at the
 * top, with the controls below it.
 */
export type Layout = 'desk' | 'sideways' | 'upright';

export function useLayout(movable: boolean): Layout {
	const touch = useMediaQuery(touchQuery(movable));
	const upright = useMediaQuery('(orientation: portrait)');
	if (!touch) return 'desk';
	return upright ? 'upright' : 'sideways';
}
