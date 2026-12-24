import { type PointerEvent, useEffect, useRef } from 'react';
import type { useViewer } from './use-viewer.ts';

/** A finger that moved less than this only tapped. */
const TAP_PX = 10;
const DOUBLE_TAP_MS = 280;
/** As far as a finger goes for the next player. */
const SWIPE_PX = 50;
const DEGREES_PER_PX = 0.35;

type Finger = { x: number; y: number };

/**
 * Fingers on the picture. A tap shows or hides the controls, two jump back or on
 * by the side they are on, and a swipe goes to the next player. In the free
 * camera a finger looks around.
 */
export function Gestures({
	viewer,
	onTap,
	onStep,
}: {
	viewer: ReturnType<typeof useViewer>;
	onTap: () => void;
	/** Back or on in time. */
	onStep: (direction: 1 | -1) => void;
}) {
	const fingers = useRef(new Map<number, Finger>());
	const from = useRef<Finger & { moved: boolean }>({
		x: 0,
		y: 0,
		moved: false,
	});
	const tap = useRef({ at: 0, side: 0, timer: 0 });
	const flying = viewer.playback.followed === null;

	useEffect(() => {
		const last = tap.current;
		return () => clearTimeout(last.timer);
	}, []);

	const onDown = (e: PointerEvent<HTMLDivElement>) => {
		e.currentTarget.setPointerCapture(e.pointerId);
		fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		from.current =
			fingers.current.size === 1
				? { x: e.clientX, y: e.clientY, moved: false }
				: { ...from.current, moved: true };
	};

	const onMove = (e: PointerEvent<HTMLDivElement>) => {
		const finger = fingers.current.get(e.pointerId);
		if (!finger) return;
		const start = from.current;
		if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < TAP_PX) {
			return;
		}
		start.moved = true;
		const right = e.clientX - finger.x;
		const down = e.clientY - finger.y;
		finger.x = e.clientX;
		finger.y = e.clientY;
		// The picture goes with the finger.
		if (flying && fingers.current.size === 1) {
			viewer.turn(-right * DEGREES_PER_PX, -down * DEGREES_PER_PX);
		}
	};

	const onUp = (e: PointerEvent<HTMLDivElement>) => {
		if (!fingers.current.delete(e.pointerId) || fingers.current.size > 0) {
			return;
		}
		const { x, y, moved } = from.current;
		if (moved) {
			const right = e.clientX - x;
			if (!flying && Math.abs(right) > SWIPE_PX && Math.abs(right) > 2 * Math.abs(e.clientY - y)) {
				viewer.followNext(right < 0 ? 1 : -1);
			}
			return;
		}
		const box = e.currentTarget.getBoundingClientRect();
		const side = x < box.left + box.width / 2 ? -1 : 1;
		const last = tap.current;
		clearTimeout(last.timer);
		if (e.timeStamp - last.at < DOUBLE_TAP_MS && side === last.side) {
			last.at = 0;
			onStep(side);
			return;
		}
		last.at = e.timeStamp;
		last.side = side;
		last.timer = window.setTimeout(onTap, DOUBLE_TAP_MS);
	};

	return (
		<div
			className="etlp-gestures"
			onPointerDown={onDown}
			onPointerMove={onMove}
			onPointerUp={onUp}
			onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
		/>
	);
}
