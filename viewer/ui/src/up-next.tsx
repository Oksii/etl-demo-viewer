import { useEffect, useEffectEvent, useState } from 'react';

const SECONDS = 10;

/** At the end of a map: the next one starts by itself unless told not to. */
export function UpNext({ label, onPlay, onCancel }: { label: string; onPlay: () => void; onCancel: () => void }) {
	const [left, setLeft] = useState(SECONDS);
	const play = useEffectEvent(onPlay);
	useEffect(() => {
		const from = performance.now();
		const timer = setInterval(() => {
			const now = SECONDS - Math.floor((performance.now() - from) / 1000);
			setLeft(Math.max(0, now));
			if (now <= 0) {
				clearInterval(timer);
				play();
			}
		}, 200);
		return () => clearInterval(timer);
	}, []);
	return (
		<div className="etlp-words etlp-next">
			<p>
				Next map: {label} in {left} s
			</p>
			<div className="etlp-group">
				<button type="button" className="etlp-button etlp-accept" onClick={onPlay}>
					Play now
				</button>
				<button type="button" className="etlp-button etlp-select" onClick={onCancel}>
					Cancel
				</button>
			</div>
		</div>
	);
}
