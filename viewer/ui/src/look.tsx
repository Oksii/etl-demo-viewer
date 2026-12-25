import { Popover } from '@base-ui/react/popover';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { PlayerOptions } from './options.ts';
import { usePopups } from './popups.ts';
import type { Look } from './viewer.ts';

/** The visitor's choices, kept for their next visit. */
const CONFIG_KEY = 'demo-viewer-own-config';
const HUD_KEY = 'demo-viewer-own-hud';
const OFF = 'off';

type Choice = {
	/** Whether their config is on. */
	config: boolean;
	/** The HUD of theirs, null for none. */
	hud: string | null;
};

/** How a recording is drawn: as the page has it, with what the visitor wants of their own config and HUD. */
export function useLook(base: Look, own: PlayerOptions['own']) {
	const huds = own?.hud === undefined ? [] : (own.huds ?? []);
	const [choice, setChoice] = useState<Choice>(() => {
		const kept = localStorage.getItem(HUD_KEY);
		const known = kept !== null && (kept === OFF || huds.includes(kept));
		const hud = known ? kept : (own?.pickedHud ?? huds[0] ?? OFF);
		return { config: localStorage.getItem(CONFIG_KEY) !== OFF, hud: hud === OFF ? null : hud };
	});
	const lookOf = ({ config, hud }: Choice): Look => ({
		config: [
			base.config,
			config && own?.config,
			hud !== null && huds.length > 0 && `set cg_shoutcasterHud "${hud.replaceAll('"', '')}"`,
		]
			.filter(Boolean)
			.join('\n'),
		hud: hud !== null && own?.hud !== undefined && huds.length > 0 ? own.hud : base.hud,
	});
	return {
		look: lookOf(choice),
		choice,
		huds,
		/** Keeps it, and gives what to draw with from now on. */
		choose: (next: Choice) => {
			setChoice(next);
			if (next.config !== choice.config) localStorage.setItem(CONFIG_KEY, next.config ? 'on' : OFF);
			if (next.hud !== choice.hud) localStorage.setItem(HUD_KEY, next.hud ?? OFF);
			return lookOf(next);
		},
	};
}

/** The visitor's own config and HUD or the usual ones, in the bar. */
export function LookButton({
	hasConfig,
	huds,
	choice,
	onChoose,
}: {
	hasConfig: boolean;
	huds: string[];
	choice: Choice;
	onChoose: (choice: Choice) => void;
}) {
	const container = usePopups();
	const row = (label: string, on: boolean, next: Choice) => (
		<Popover.Close
			key={label}
			aria-pressed={on}
			className="etlp-button etlp-player"
			onClick={() => !on && onChoose(next)}
		>
			<span className="etlp-name">{label}</span>
		</Popover.Close>
	);
	return (
		<Popover.Root>
			<Popover.Trigger aria-label="Config and HUD" className="etlp-button etlp-select">
				Config
				<ChevronDown size={14} aria-hidden />
			</Popover.Trigger>
			<Popover.Portal container={container}>
				<Popover.Positioner className="etlp-positioner" side="top" align="end" sideOffset={8}>
					<Popover.Popup finalFocus={false} className="etlp-popup etlp-players etlp-look">
						{hasConfig ? (
							<section>
								<h2>Config</h2>
								{row('My config', choice.config, { ...choice, config: true })}
								{row('Default config', !choice.config, { ...choice, config: false })}
							</section>
						) : null}
						{huds.length > 0 ? (
							<section>
								<h2>HUD</h2>
								{huds.map((hud) => row(hud, choice.hud === hud, { ...choice, hud }))}
								{row('Default HUD', choice.hud === null, { ...choice, hud: null })}
							</section>
						) : null}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
