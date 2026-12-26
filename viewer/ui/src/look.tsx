import { useState } from 'react';
import type { PlayerOptions } from './options.ts';
import type { Look } from './viewer.ts';

/** The visitor's choices, kept for their next visit. */
const CONFIG_KEY = 'demo-viewer-own-config';
const HUD_KEY = 'demo-viewer-own-hud';
const OFF = 'off';

export type Choice = {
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
