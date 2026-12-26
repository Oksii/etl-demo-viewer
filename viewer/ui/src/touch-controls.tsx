import { ListOrdered, type LucideIcon, Maximize, Pause, Play, ScanEye, Video, Volume2, VolumeX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Time } from './controls.tsx';
import { IconButton } from './icon-button.tsx';
import { type Live, LiveButton } from './live-button.tsx';
import { SpeedSelect } from './select.tsx';
import type { useViewer } from './use-viewer.ts';

/** The controls for fingers: two rows sideways, the views with their names upright. */
export function TouchControls({
	viewer,
	upright,
	live,
	players,
	choices,
	onFullscreen,
	children,
}: {
	viewer: ReturnType<typeof useViewer>;
	upright: boolean;
	live?: Live;
	players?: ReactNode;
	choices?: ReactNode;
	/** Where the browser can: an iPhone's cannot. */
	onFullscreen?: () => void;
	/** The timeline. */
	children: ReactNode;
}) {
	const { clock, playback, volume } = viewer;
	const time = (
		<div className="etlp-group">
			<Time clock={clock} lengthMs={playback.lengthMs} />
			{live ? <LiveButton live={live} clock={clock} /> : null}
		</div>
	);
	const views: [LucideIcon, string, boolean, () => void][] = [
		[Video, 'Free camera', playback.followed === null, viewer.toggleCamera],
		[ScanEye, 'Wallhack', playback.wallhack, viewer.toggleWallhack],
		[ListOrdered, 'Scores', playback.scores, viewer.toggleScores],
	];
	const playing = (
		<div className="etlp-group">
			<IconButton aria-label={playback.playing ? 'Pause' : 'Play'} onClick={viewer.toggle}>
				{playback.playing ? <Pause size={18} /> : <Play size={18} />}
			</IconButton>
			<SpeedSelect speed={playback.speed} onSpeed={viewer.setSpeed} />
		</div>
	);
	const screen = (
		<div className="etlp-group">
			<IconButton
				aria-label="30 frames per second"
				aria-pressed={viewer.capped}
				className="etlp-fps"
				onClick={viewer.toggleCapped}
			>
				<b>30</b>
				fps
			</IconButton>
			{/* On or off: a phone has buttons for the rest. */}
			<IconButton
				aria-label={volume > 0 ? 'Mute' : 'Sound on'}
				onClick={() => viewer.setVolume(volume > 0 ? 0 : 0.5)}
			>
				{volume > 0 ? <Volume2 size={18} /> : <VolumeX size={18} />}
			</IconButton>
			{onFullscreen ? (
				<IconButton aria-label="Full screen" onClick={onFullscreen}>
					<Maximize size={18} />
				</IconButton>
			) : null}
		</div>
	);
	if (!upright) {
		return (
			<div className="etlp-rows">
				<div className="etlp-row">
					{time}
					<div className="etlp-grow">{children}</div>
				</div>
				<div className="etlp-row etlp-apart">
					{playing}
					{players}
					{choices}
					<div className="etlp-group">
						{views.map(([Icon, label, on, toggle]) => (
							<IconButton key={label} aria-label={label} aria-pressed={on} onClick={toggle}>
								<Icon size={18} />
							</IconButton>
						))}
					</div>
					{screen}
				</div>
			</div>
		);
	}
	return (
		<div className="etlp-rows">
			{children}
			<div className="etlp-row etlp-apart">
				{time}
				{choices}
			</div>
			<div className="etlp-row etlp-apart">
				{playing}
				{screen}
			</div>
			<div className="etlp-views">
				{views.map(([Icon, label, on, toggle]) => (
					<button
						key={label}
						type="button"
						className="etlp-button etlp-view"
						aria-pressed={on}
						onClick={toggle}
					>
						<Icon size={18} aria-hidden />
						{label}
					</button>
				))}
			</div>
		</div>
	);
}
