import { Popover } from '@base-ui/react/popover';
import { Settings } from 'lucide-react';
import type { Choice } from './look.tsx';
import { usePopups } from './popups.ts';

/** The wheel sets any between them. */
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

/** How fast it plays, and the visitor's own config and HUD or the usual ones. */
export function SettingsButton({
	speed,
	onSpeed,
	hasConfig,
	huds,
	choice,
	onChoose,
}: {
	speed: number;
	onSpeed: (speed: number) => void;
	hasConfig: boolean;
	huds: string[];
	choice: Choice;
	onChoose: (choice: Choice) => void;
}) {
	const container = usePopups();
	const row = (label: string, on: boolean, choose: () => void) => (
		<Popover.Close
			key={label}
			aria-pressed={on}
			className="etlp-button etlp-player"
			onClick={() => !on && choose()}
		>
			<span className="etlp-name">{label}</span>
		</Popover.Close>
	);
	return (
		<Popover.Root>
			<Popover.Trigger aria-label="Settings" className="etlp-button etlp-icon-button">
				<Settings size={16} aria-hidden />
			</Popover.Trigger>
			<Popover.Portal container={container}>
				<Popover.Positioner className="etlp-positioner" side="top" align="end" sideOffset={8}>
					<Popover.Popup finalFocus={false} className="etlp-popup etlp-players etlp-settings">
						<section>
							<h2>Speed</h2>
							{[...new Set([...SPEEDS, speed])]
								.sort((a, b) => a - b)
								.map((s) => row(`${s}×`, s === speed, () => onSpeed(s)))}
						</section>
						{hasConfig ? (
							<section>
								<h2>Config</h2>
								{row('My config', choice.config, () => onChoose({ ...choice, config: true }))}
								{row('Default config', !choice.config, () => onChoose({ ...choice, config: false }))}
							</section>
						) : null}
						{huds.length > 0 ? (
							<section>
								<h2>HUD</h2>
								{huds.map((hud) => row(hud, choice.hud === hud, () => onChoose({ ...choice, hud })))}
								{row('Default HUD', choice.hud === null, () => onChoose({ ...choice, hud: null }))}
							</section>
						) : null}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
