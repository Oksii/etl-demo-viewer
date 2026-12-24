import clsx from 'clsx';
import { memo, type PointerEvent, useEffect, useRef, useState } from 'react';
import { type Clock, formatMmss, useClock } from './clock.ts';
import type { PlayerOptions, Round, TimelineEvent } from './options.ts';

const PREVIEW_WIDTH = 248;
/** A phone has no height for much in it. */
const WIDE_PREVIEW_WIDTH = 360;

/**
 * The whole recording: its rounds, every kill (the first team's up, the
 * second's down) and objective in them, and a preview of the moment under the
 * mouse.
 */
export function Timeline({
	clock,
	lengthMs,
	rounds,
	events,
	renderPreview,
	wide,
	onSeek,
}: {
	clock: Clock;
	lengthMs: number;
	rounds: readonly Round[];
	events: readonly TimelineEvent[];
	renderPreview: PlayerOptions['renderPreview'];
	wide: boolean;
	onSeek: (ms: number) => void;
}) {
	const now = useClock(clock, 90);
	const [card] = useState(() => document.createElement('div'));
	const [hover, setHover] = useState<{ ms: number; left: number } | null>(null);
	const [dragging, setDragging] = useState(false);
	const previewWidth = renderPreview ? (wide ? WIDE_PREVIEW_WIDTH : PREVIEW_WIDTH) : 72;
	const shown = dragging && hover ? hover.ms : now;
	const percent = (ms: number) => `${(100 * ms) / lengthMs}%`;

	const point = (e: PointerEvent<HTMLDivElement>) => {
		const box = e.currentTarget.getBoundingClientRect();
		const x = Math.max(0, Math.min(box.width, e.clientX - box.left));
		const ms = (x / box.width) * lengthMs;
		const half = Math.min(previewWidth, box.width) / 2;
		setHover({ ms, left: Math.max(half, Math.min(box.width - half, x)) });
		return ms;
	};

	return (
		<div
			role="slider"
			tabIndex={0}
			aria-label="Time in the recording"
			aria-valuemin={0}
			aria-valuemax={Math.round(lengthMs / 1000)}
			aria-valuenow={Math.round(now / 1000)}
			aria-valuetext={formatMmss(now)}
			className="etlp-timeline"
			onPointerDown={(e) => {
				e.currentTarget.setPointerCapture(e.pointerId);
				setDragging(true);
				point(e);
			}}
			onPointerMove={point}
			// A jump loads the map again, so a drag only jumps where it ends.
			onPointerUp={(e) => {
				if (dragging) onSeek(point(e));
				setDragging(false);
			}}
			onPointerCancel={() => setDragging(false)}
			onPointerLeave={() => setHover(null)}
		>
			{rounds.map((round) => (
				<div
					key={round.number}
					className="etlp-round"
					style={{ left: percent(round.startMs), width: percent(round.endMs - round.startMs) }}
				>
					Round {round.number}
				</div>
			))}
			<Kills events={events} lengthMs={lengthMs} />
			<div className="etlp-track" />
			<div className="etlp-track etlp-played" style={{ width: percent(shown) }} />
			<Objectives events={events} lengthMs={lengthMs} />
			{hover ? <div className="etlp-hover" style={{ left: percent(hover.ms) }} /> : null}
			<div className="etlp-now" style={{ left: percent(shown) }} />
			{hover ? (
				<div className="etlp-preview" style={{ left: hover.left, width: previewWidth }}>
					{renderPreview ? (
						<Preview card={card} ms={hover.ms} wide={wide} render={renderPreview} />
					) : (
						<p>{formatMmss(hover.ms)}</p>
					)}
				</div>
			) : null}
		</div>
	);
}

/** The page's own card, in the one element it always gets. */
function Preview({
	card,
	ms,
	wide,
	render,
}: {
	card: HTMLElement;
	ms: number;
	wide: boolean;
	render: NonNullable<PlayerOptions['renderPreview']>;
}) {
	const place = useRef<HTMLDivElement>(null);
	useEffect(() => {
		place.current?.append(card);
	}, [card]);
	useEffect(() => render(card, ms, wide), [render, card, ms, wide]);
	return <div ref={place} />;
}

type Marks = { events: readonly TimelineEvent[]; lengthMs: number };

/** Every kill, on the side of the team that made it. */
const Kills = memo(function Kills({ events, lengthMs }: Marks) {
	const paths = ['', ''];
	for (const { kind, team, ms } of events) {
		if (kind !== 'kill' || team === null) continue;
		const x = (1000 * ms) / lengthMs;
		paths[team] += team === 0 ? `M${x} 27V14` : `M${x} 37V50`;
	}
	return (
		<svg viewBox="0 0 1000 64" preserveAspectRatio="none" className="etlp-kills" aria-hidden>
			{paths.map((d, team) => (
				<path
					key={team}
					d={d}
					className={`etlp-team-${team}`}
					strokeWidth={1.5}
					vectorEffect="non-scaling-stroke"
				/>
			))}
		</svg>
	);
});

const Objectives = memo(function Objectives({ events, lengthMs }: Marks) {
	return events
		.filter(({ kind }) => kind === 'objective')
		.map(({ ms, team }, i) => (
			<span
				key={i}
				className={clsx('etlp-objective', team !== null && `etlp-team-${team}`)}
				style={{ left: `${(100 * ms) / lengthMs}%` }}
			/>
		));
});
