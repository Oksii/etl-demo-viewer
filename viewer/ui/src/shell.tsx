import clsx from 'clsx';
import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Controls } from './controls.tsx';
import { Fly } from './fly.tsx';
import { Gestures } from './gestures.tsx';
import type { Live } from './live-button.tsx';
import { PopupsContext } from './popups.ts';
import { Prompt } from './prompt.tsx';
import { License, StageCover } from './stage.tsx';
import { TouchControls } from './touch-controls.tsx';
import { useLayout } from './use-layout.ts';
import type { useViewer } from './use-viewer.ts';
import { useWakeLock } from './use-wake-lock.ts';

/** The bar goes this long after the mouse last moved. */
const REST_MS = 3_000;
const STEP_MS = 15_000;

/** The game, with the bar and what is said meanwhile. */
export function Shell({
	viewer,
	image,
	recordingBytes,
	back,
	live,
	onPictureInPicture,
	players,
	playerList,
	choices,
	settings,
	card,
	timeline,
}: {
	viewer: ReturnType<typeof useViewer>;
	/** The map's picture. */
	image?: string;
	recordingBytes: number;
	back?: { href: string; label: string };
	/** While the match is live. */
	live?: Live;
	onPictureInPicture?: () => void;
	/** Who to follow, for the bar. */
	players?: ReactNode;
	/** The same as a list, for below the picture. */
	playerList?: ReactNode;
	/** What there is to choose from: the map and the HUD. */
	choices?: ReactNode;
	settings: ReactNode;
	/** Over the picture, once it has come to its end. */
	card?: ReactNode;
	timeline: ReactNode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const bar = useRef<HTMLDivElement>(null);
	const [popups, setPopups] = useState<HTMLElement | null>(null);
	const { fullScreen, toggleFullScreen } = useFullScreen(root);
	const layout = useLayout(Boolean(onPictureInPicture));
	const touch = layout !== 'desk';
	const upright = layout === 'upright';
	const { awake, setAwake } = useAwake(root, bar, touch);
	const { canvas, clock, stage, playback, map, seek, toggle } = viewer;
	const flying = viewer.shown && playback.followed === null;
	const step = (direction: 1 | -1) => seek(clock.now() + direction * STEP_MS);
	useKeys({ toggle, back: () => step(-1), on: () => step(1) });
	useWakeLock(touch && playback.playing);
	useEffect(() => {
		if (touch && fullScreen) lockSideways();
	}, [touch, fullScreen]);

	// Upright they are never over the picture.
	const showBar = awake || upright;
	// The stick is where the bar is: the bar goes as the camera flies off.
	const [wasFlying, setWasFlying] = useState(flying);
	if (flying !== wasFlying) {
		setWasFlying(flying);
		if (flying && touch) setAwake(false);
	}
	const over = viewer.licensed ? (
		<StageCover stage={stage} map={map} image={image} recordingBytes={recordingBytes} />
	) : (
		<License image={image} onAccept={viewer.acceptLicense} />
	);
	return (
		<PopupsContext value={popups}>
			<div ref={root} className={clsx('etlp', `etlp-${layout}`, touch && 'etlp-touch', !awake && 'etlp-resting')}>
				<div className="etlp-picture">
					<canvas ref={canvas} />
					{viewer.shown ? over : null}
					{touch && viewer.shown ? (
						<Gestures viewer={viewer} onTap={() => setAwake(!awake)} onStep={step} />
					) : null}
					{viewer.shown && playback.waiting ? (
						<p className="etlp-jump">Waiting for more of the recording</p>
					) : null}
					{viewer.shown ? card : null}
				</div>
				{viewer.shown ? null : over}
				{back ? (
					<a href={back.href} className={clsx('etlp-back', viewer.shown && !awake && 'etlp-away')}>
						<ArrowLeft size={13} aria-hidden />
						{back.label}
					</a>
				) : null}
				{viewer.shown ? (
					<div
						ref={bar}
						// Clicked rather than tabbed to: the keys are the game's again.
						onClick={(e) => {
							if (e.detail > 0) (document.activeElement as HTMLElement).blur();
						}}
						className={clsx('etlp-bar', !showBar && 'etlp-away')}
					>
						{touch ? (
							<TouchControls
								viewer={viewer}
								upright={upright}
								live={live}
								players={upright ? undefined : players}
								choices={choices}
								settings={settings}
								onFullscreen={document.fullscreenEnabled ? toggleFullScreen : undefined}
							>
								{timeline}
							</TouchControls>
						) : (
							<Controls
								viewer={viewer}
								live={live}
								onPictureInPicture={onPictureInPicture}
								players={players}
								choices={choices}
								settings={settings}
								onFullscreen={toggleFullScreen}
							>
								{timeline}
							</Controls>
						)}
					</div>
				) : null}
				{viewer.shown && viewer.prompting ? (
					<Prompt
						onCommand={(command) => {
							switch (command.does) {
								case 'skip':
									return seek(clock.now() + command.ms);
								case 'seek':
									return seek(command.ms);
								case 'speed':
									return viewer.setSpeed(command.speed);
								case 'toggle':
									return toggle();
							}
						}}
						onClose={() => viewer.setPrompting(false)}
					/>
				) : null}
				{upright && viewer.shown && !flying ? <div className="etlp-below">{playerList}</div> : null}
				{touch && flying && (upright || !awake) ? <Fly viewer={viewer} /> : null}
				<div ref={setPopups} />
			</div>
		</PopupsContext>
	);
}

/** The player itself: what else is on the page stays behind. */
function useFullScreen(root: React.RefObject<HTMLElement | null>) {
	const [fullScreen, setFullScreen] = useState(false);
	useEffect(() => {
		const onChange = () => setFullScreen(document.fullscreenElement === root.current);
		document.addEventListener('fullscreenchange', onChange);
		return () => document.removeEventListener('fullscreenchange', onChange);
	}, [root]);
	const toggleFullScreen = () => void (fullScreen ? document.exitFullscreen() : root.current?.requestFullscreen());
	return { fullScreen, toggleFullScreen };
}

/** Where a browser can; the others leave it to whoever holds the phone. */
function lockSideways() {
	const { orientation } = screen as {
		orientation?: { lock?: (to: 'landscape') => Promise<void> };
	};
	orientation?.lock?.('landscape').catch(() => {});
}

/**
 * Whether to show the bar. With a mouse: while it moved lately, or is on the bar
 * or in something it opened. By touch the page says, and it goes again unless a
 * finger was on the bar lately.
 */
function useAwake(root: React.RefObject<HTMLElement | null>, bar: React.RefObject<HTMLElement | null>, touch: boolean) {
	const [awake, setAwake] = useState(true);
	useEffect(() => {
		if (!awake) return;
		let timer: ReturnType<typeof setTimeout>;
		const rest = () => {
			if (
				// A finger leaves its hover behind.
				(!touch && bar.current?.matches(':hover')) ||
				root.current?.querySelector('[data-popup-open]')
			) {
				timer = setTimeout(rest, REST_MS);
			} else {
				setAwake(false);
			}
		};
		const stay = (e?: Event) => {
			if (touch && e && !bar.current?.contains(e.target as Node)) return;
			clearTimeout(timer);
			timer = setTimeout(rest, REST_MS);
		};
		stay();
		const moves = ['pointermove', 'pointerdown'] as const;
		for (const type of moves) window.addEventListener(type, stay);
		return () => {
			clearTimeout(timer);
			for (const type of moves) window.removeEventListener(type, stay);
		};
	}, [awake, root, bar, touch]);
	useEffect(() => {
		if (touch) return;
		const wake = () => {
			// In the free camera the mouse looks around.
			if (!document.pointerLockElement) setAwake(true);
		};
		window.addEventListener('pointermove', wake);
		return () => window.removeEventListener('pointermove', wake);
	}, [touch]);
	return { awake, setAwake };
}

/** The page's own keys; the viewer takes the rest, and these while it flies. */
function useKeys(actions: { toggle: () => void; back: () => void; on: () => void }) {
	const latest = useRef(actions);
	useEffect(() => {
		latest.current = actions;
	});
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const action = (
				{
					Space: 'toggle',
					KeyP: 'toggle',
					ArrowLeft: 'back',
					ArrowRight: 'on',
				} as const
			)[e.code];
			if (
				!action ||
				e.ctrlKey ||
				e.altKey ||
				e.metaKey ||
				(e.target as Element).closest?.('button, a, input, [role=listbox], [role=dialog]')
			) {
				return;
			}
			e.preventDefault();
			latest.current[action]();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, []);
}
