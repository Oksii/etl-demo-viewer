import { Popover } from '@base-ui/react/popover';
import { ChevronDown } from 'lucide-react';
import { ColoredName } from './colored-name.tsx';
import { usePopups } from './popups.ts';
import type { ViewerPlayer } from './viewer.ts';

type Props = {
	players: ViewerPlayer[];
	/** Nobody in the free camera. */
	followed: number | null;
	onFollow: (slot: number) => void;
};

/** Who to follow, in the bar. */
export function PlayersButton({
	keys,
	...props
}: Props & {
	/** Whether there is a keyboard: the list has the keys the game's HUD gives them. */
	keys: boolean;
}) {
	const container = usePopups();
	const followed = props.players.find(({ slot }) => slot === props.followed);
	return (
		<Popover.Root>
			<Popover.Trigger aria-label="Player" className="etlp-button etlp-select etlp-players-button">
				{followed ? <ColoredName name={followed.name} /> : 'Free camera'}
				<ChevronDown size={14} aria-hidden />
			</Popover.Trigger>
			<Popover.Portal container={container}>
				<Popover.Positioner className="etlp-positioner" side="top" align="end" sideOffset={8}>
					<Popover.Popup finalFocus={false} className="etlp-popup etlp-players">
						<PlayerList {...props} keys={keys} popup />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** Both teams side by side, to pick one from. */
export function PlayerList({
	players,
	followed,
	onFollow,
	keys = false,
	popup = false,
}: Props & {
	keys?: boolean;
	/** In one, which a pick closes. */
	popup?: boolean;
}) {
	const Row = popup ? Popover.Close : 'button';
	// Axis first: the HUD numbers its players F1 to F6, those of the Allies F7 to F12.
	return (['axis', 'allies'] as const).map((side, team) => (
		<section key={side} data-side={side}>
			<h2>{side === 'axis' ? 'Axis' : 'Allies'}</h2>
			{players
				.filter((p) => p.team === side)
				.map(({ slot, name }, i) => (
					<Row
						key={slot}
						type="button"
						data-slot={slot}
						aria-pressed={slot === followed}
						className="etlp-button etlp-player"
						onClick={() => onFollow(slot)}
					>
						<ColoredName name={name} />
						{keys ? <kbd>F{team * 6 + i + 1}</kbd> : null}
					</Row>
				))}
		</section>
	));
}
