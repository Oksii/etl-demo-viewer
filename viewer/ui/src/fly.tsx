import { ArrowDown, ArrowUp, Crosshair } from 'lucide-react';
import { type ComponentProps, type PointerEvent, useEffect, useRef, useState } from 'react';
import type { useViewer } from './use-viewer.ts';

/** As far as the stick goes from its middle. */
const REACH_PX = 44;

/** For the free camera, by touch: a stick for the left thumb, up and down for the right. */
export function Fly({
	viewer: { fly, followNearest },
}: {
	viewer: Pick<ReturnType<typeof useViewer>, 'fly' | 'followNearest'>;
}) {
	const [stick, setStick] = useState({ x: 0, y: 0 });
	const [up, setUp] = useState(0);
	const latest = useRef(fly);
	useEffect(() => {
		latest.current = fly;
	});
	useEffect(() => {
		latest.current(-stick.y, stick.x, up);
	}, [stick, up]);
	// Hidden with a thumb still on it.
	useEffect(() => () => latest.current(0, 0, 0), []);

	const push = (e: PointerEvent<HTMLDivElement>) => {
		if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
		const box = e.currentTarget.getBoundingClientRect();
		const x = (e.clientX - box.left - box.width / 2) / REACH_PX;
		const y = (e.clientY - box.top - box.height / 2) / REACH_PX;
		const far = Math.max(1, Math.hypot(x, y));
		setStick({ x: x / far, y: y / far });
	};
	const letGo = () => setStick({ x: 0, y: 0 });
	const hold = (direction: 1 | -1): ComponentProps<'button'> => ({
		onPointerDown: () => setUp(direction),
		onPointerUp: () => setUp(0),
		onPointerLeave: () => setUp(0),
		onPointerCancel: () => setUp(0),
		onContextMenu: (e) => e.preventDefault(),
	});

	return (
		<div className="etlp-fly">
			<div
				aria-label="Fly"
				className="etlp-stick"
				onPointerDown={(e) => {
					e.currentTarget.setPointerCapture(e.pointerId);
					push(e);
				}}
				onPointerMove={push}
				onPointerUp={letGo}
				onPointerCancel={letGo}
			>
				<span
					style={{
						transform: `translate(calc(-50% + ${stick.x * REACH_PX}px), calc(-50% + ${stick.y * REACH_PX}px))`,
					}}
				/>
			</div>
			<div className="etlp-fly-buttons">
				<button
					type="button"
					aria-label="Follow the nearest player"
					className="etlp-fly-button"
					onClick={followNearest}
				>
					<Crosshair size={20} aria-hidden />
				</button>
				<div className="etlp-fly-heights">
					<button type="button" aria-label="Up" className="etlp-fly-button" {...hold(1)}>
						<ArrowUp size={20} aria-hidden />
					</button>
					<button type="button" aria-label="Down" className="etlp-fly-button" {...hold(-1)}>
						<ArrowDown size={20} aria-hidden />
					</button>
				</div>
			</div>
		</div>
	);
}
