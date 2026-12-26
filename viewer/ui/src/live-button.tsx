import { type Clock, useClock } from './clock.ts';

/** Goes to the match's latest moment, and says whether this is it. */
export type Live = { isHere: (nowMs: number) => boolean; go: () => void };

export function LiveButton({ live, clock }: { live: Live; clock: Clock }) {
	const here = live.isHere(useClock(clock, 500));
	return (
		<button
			type="button"
			className="etlp-button etlp-select etlp-live"
			aria-pressed={here}
			onClick={() => {
				if (!here) live.go();
			}}
		>
			Live
		</button>
	);
}
