import type { ReactNode } from 'react';
import { formatMmss } from './clock.ts';
import type { ViewerStage } from './use-viewer.ts';
import { LICENSE_URL, type ViewerErrorReason } from './viewer.ts';

const FAILED: Record<ViewerErrorReason, string> = {
	license: 'The game files need their licence accepted first.',
	webgl: "This browser can't draw the game: it has no WebGL 2, or it is switched off.",
	browser: 'This browser is too old to run the game. Update it, or use another one.',
	recording: 'The recording could not be downloaded. It may have been deleted.',
	format: 'This file is no recording or demo of the game, or it is damaged.',
	mod: "This demo was not recorded with ET: Legacy's own mod, and only that one can be played here.",
	map: 'This map could not be downloaded.',
	files: 'The game files could not be downloaded. Try again in a moment.',
	engine: 'The game stopped. Reload the page to start it again.',
};

/** More than this on top of the recording: the game's own files are among it. */
const GAME_FILES_BYTES = 60e6;

/** What is over the picture while there is none to see. */
export function StageCover({
	stage,
	map,
	image,
	recordingBytes,
}: {
	stage: ViewerStage;
	map: string;
	image?: string;
	recordingBytes: number;
}) {
	switch (stage.name) {
		case 'playing':
			return null;
		case 'jump':
			return <p className="etlp-jump">Skipping to {formatMmss(stage.toMs)}</p>;
		case 'failed':
			return (
				<Cover image={image}>
					<p role="alert">
						{stage.reason === 'engine' && stage.atMs !== undefined
							? `The game stopped at ${formatMmss(stage.atMs)} on ${map}. Reload the page to start it again.`
							: FAILED[stage.reason]}
					</p>
				</Cover>
			);
		case 'map':
			return (
				<Cover image={image}>
					<p>Loading {map}</p>
					<Progress />
				</Cover>
			);
		case 'download':
			return (
				<Cover image={image}>
					<p>
						Downloading
						{stage.total > 0
							? `, ${Math.round(stage.loaded / 1e6)} of ${Math.round(stage.total / 1e6)} MB`
							: ''}
					</p>
					<Progress of={stage.total > 0 ? stage.loaded / stage.total : 0} />
					{stage.total - recordingBytes > GAME_FILES_BYTES ? (
						<p className="etlp-small">
							Most of this is the game itself: its maps, models and sounds. Your browser keeps them, so
							only the first time is slow. After that, a demo downloads only its recording, and its map if
							that is new.
						</p>
					) : null}
				</Cover>
			);
	}
}

/** The original game files are free, under a licence each player accepts. */
export function License({ image, onAccept }: { image?: string; onAccept: () => void }) {
	return (
		<Cover image={image}>
			<p>
				This plays the recording in the game itself, with the original files of Wolfenstein: Enemy Territory.
				They are free under id Software&apos;s{' '}
				<a href={LICENSE_URL} target="_blank" rel="noreferrer">
					licence
				</a>
				.
			</p>
			<p className="etlp-small">
				The first time downloads about 130 MB of game files. Your browser keeps them, so the next demo starts
				much sooner.
			</p>
			<button type="button" className="etlp-button etlp-accept" onClick={onAccept}>
				Accept and watch
			</button>
		</Cover>
	);
}

/** The map's picture with a few words on it. */
export function Cover({ image, children }: { image?: string; children: ReactNode }) {
	return (
		<div className="etlp-cover">
			{image ? <img src={image} alt="" /> : null}
			<div className="etlp-words">{children}</div>
		</div>
	);
}

function Progress({ of }: { of?: number }) {
	return (
		<div className="etlp-progress">
			<div
				className={of === undefined ? 'etlp-pulse' : undefined}
				style={{ width: of === undefined ? '100%' : `${100 * of}%` }}
			/>
		</div>
	);
}
