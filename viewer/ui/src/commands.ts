/** What someone can type under the chat key, as on an ETLTV server. */
export type DemoCommand =
	{ does: 'skip'; ms: number } | { does: 'seek'; ms: number } | { does: 'speed'; speed: number } | { does: 'toggle' };

/** 90, 1:30 or 1.5, in ms. */
function msOf(time: string): number | null {
	const parts = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(time);
	return parts && (Number(parts[1] ?? 0) * 60 + Number(parts[2])) * 1000;
}

/** Null for anything that is no command. */
export function parseDemoCommand(line: string): DemoCommand | null {
	const [name, value = '', ...rest] = line
		.trim()
		.toLowerCase()
		.replace(/^[./\\]*(tv\s+)?[./\\]*/, '')
		.split(/\s+/);
	if (rest.length > 0) return null;
	const back = value.startsWith('-');
	const ms = msOf(value.replace(/^[-+]/, ''));
	switch (name) {
		case 'ff':
		case 'fastforward':
		case 'skip':
			return ms === null ? null : { does: 'skip', ms: back ? -ms : ms };
		case 'rew':
		case 'rewind':
			return ms === null ? null : { does: 'skip', ms: -ms };
		case 'seek':
			return ms === null || back ? null : { does: 'seek', ms };
		case 'speed':
		case 'timescale': {
			const speed = Number(value);
			return speed > 0 ? { does: 'speed', speed } : null;
		}
		case 'pause':
		case 'pausedemo':
			return value ? null : { does: 'toggle' };
		default:
			return null;
	}
}
