import { Popover } from '@base-ui/react/popover';
import { Keyboard } from 'lucide-react';
import { type Bind, keyFor } from './binds.ts';
import { usePopups } from './popups.ts';

type Keys = [title: string, keys: [key: string, does: string][]][];

/** By their own binds, where they have them. */
const keysFor = (key: (command: string, usual: string) => string): Keys => [
	[
		'Playback',
		[
			['Space, P', 'Play or pause'],
			['← →', '15 seconds back or on'],
			['Wheel', 'Speed'],
			[key('+scores', 'Tab'), 'Scores'],
			['Enter', 'View from outside; arrows turn it'],
			['X', 'Wallhack: players through walls'],
			[key('messagemode', 'T'), 'Type a command, such as ff 30'],
			['`', 'Console'],
		],
	],
	[
		'Players',
		[
			['Click', 'Next player'],
			['F1 to F12', 'The player with that key'],
		],
	],
	[
		'Free camera',
		[
			[key('+activate', 'F'), 'In, and back to the player'],
			[[key('+forward', 'W'), key('+moveleft', 'A'), key('+back', 'S'), key('+moveright', 'D')].join(' '), 'Fly'],
			[`${key('+moveup', 'Space')}, ${key('+movedown', 'C')}`, 'Up, down'],
			[key('+sprint', 'Shift'), 'Faster'],
			['Click', 'The nearest player'],
			['Esc', 'Give the mouse back'],
		],
	],
];

/** The keys of the game's own demo viewer, and ours. */
export function KeysList({ onePlayer, binds }: { onePlayer: boolean; binds: Bind[] }) {
	const container = usePopups();
	return (
		<Popover.Root>
			<Popover.Trigger aria-label="Keys" className="etlp-button etlp-icon-button">
				<Keyboard size={16} aria-hidden />
			</Popover.Trigger>
			<Popover.Portal container={container}>
				<Popover.Positioner className="etlp-positioner" side="top" align="end" sideOffset={8}>
					<Popover.Popup finalFocus={false} className="etlp-popup etlp-keys">
						{keysFor((command, usual) => keyFor(binds, command, usual) ?? '-')
							.filter(([title]) => !onePlayer || title !== 'Players')
							.map(([title, keys]) => (
								<section key={title}>
									<h2>{title}</h2>
									<dl>
										{keys.map(([key, does]) => (
											<div key={key}>
												<dt>{key}</dt>
												<dd>{does}</dd>
											</div>
										))}
									</dl>
								</section>
							))}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
