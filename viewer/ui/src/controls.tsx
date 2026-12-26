import { Maximize, Pause, PictureInPicture2, Play, Volume2, VolumeX } from 'lucide-react';
import type { ReactNode } from 'react';
import { keyFor } from './binds.ts';
import { type Clock, formatMmss, useClock } from './clock.ts';
import { IconButton } from './icon-button.tsx';
import { KeysList } from './keys.tsx';
import { type Live, LiveButton } from './live-button.tsx';
import { SpeedSelect } from './select.tsx';
import type { Playback, useViewer } from './use-viewer.ts';

/** Playback, the timeline, the camera, the sound and the screen, in one row. */
export function Controls({
	viewer,
	live,
	onPictureInPicture,
	players,
	choices,
	onFullscreen,
	children,
}: {
	viewer: ReturnType<typeof useViewer>;
	live?: Live;
	onPictureInPicture?: () => void;
	/** The list to follow one from, where there are several. */
	players?: ReactNode;
	/** The map and the HUD, where there are several. */
	choices?: ReactNode;
	onFullscreen: () => void;
	/** The timeline. */
	children: ReactNode;
}) {
	const { clock, playback, binds, volume } = viewer;
	return (
		<div className="etlp-row">
			<IconButton aria-label={playback.playing ? 'Pause' : 'Play'} onClick={viewer.toggle}>
				{playback.playing ? <Pause size={16} /> : <Play size={16} />}
			</IconButton>
			<Time clock={clock} playback={playback} />
			{live ? <LiveButton live={live} clock={clock} /> : null}
			<SpeedSelect speed={playback.speed} onSpeed={viewer.setSpeed} />
			<div className="etlp-grow">{children}</div>
			{players}
			{choices}
			<span className="etlp-hint">
				<kbd>{keyFor(binds, '+activate', 'F') ?? 'Numpad Enter'}</kbd> free camera
			</span>
			<span className="etlp-hint">
				<kbd>X</kbd> wallhack
			</span>
			<label className="etlp-volume">
				{volume > 0 ? <Volume2 size={16} /> : <VolumeX size={16} />}
				<input
					type="range"
					min={0}
					max={1}
					step={0.01}
					value={volume}
					aria-label="Volume"
					onChange={(e) => viewer.setVolume(Number(e.target.value))}
				/>
			</label>
			<KeysList onePlayer={!players} binds={binds} />
			{onPictureInPicture ? (
				<IconButton aria-label="Picture in picture" onClick={onPictureInPicture}>
					<PictureInPicture2 size={16} />
				</IconButton>
			) : null}
			<IconButton aria-label="Full screen" onClick={onFullscreen}>
				<Maximize size={16} />
			</IconButton>
		</div>
	);
}

export function Time({ clock, playback: { live, lengthMs } }: { clock: Clock; playback: Playback }) {
	const now = useClock(clock, 90);
	return (
		<span className="etlp-time">
			{formatMmss(now)}
			{live ? null : <span> / {formatMmss(lengthMs)}</span>}
		</span>
	);
}
