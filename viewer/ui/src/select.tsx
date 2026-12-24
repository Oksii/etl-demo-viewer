import { Select as Base } from '@base-ui/react/select';
import { ChevronDown } from 'lucide-react';
import { usePopups } from './popups.ts';

type Option = { value: string; label: string };

/** One of a few, opening upwards as it is in the bar. */
export function Select({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: string;
	options: Option[];
	onChange: (value: string) => void;
}) {
	const container = usePopups();
	return (
		<Base.Root value={value} items={options} onValueChange={(next) => next !== null && onChange(next)}>
			<Base.Trigger aria-label={label} className="etlp-button etlp-select">
				<Base.Value />
				<ChevronDown size={14} aria-hidden />
			</Base.Trigger>
			<Base.Portal container={container}>
				<Base.Positioner className="etlp-positioner" side="top" sideOffset={6} alignItemWithTrigger={false}>
					<Base.Popup className="etlp-popup etlp-options" finalFocus={false}>
						{options.map((option) => (
							<Base.Item key={option.value} value={option.value} className="etlp-option">
								<Base.ItemText>{option.label}</Base.ItemText>
							</Base.Item>
						))}
					</Base.Popup>
				</Base.Positioner>
			</Base.Portal>
		</Base.Root>
	);
}

/** The wheel sets any between them. */
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

export function SpeedSelect({ speed, onSpeed }: { speed: number; onSpeed: (speed: number) => void }) {
	return (
		<Select
			label="Speed"
			value={String(speed)}
			onChange={(value) => onSpeed(Number(value))}
			options={[...new Set([...SPEEDS, speed])]
				.sort((a, b) => a - b)
				.map((s) => ({ value: String(s), label: `${s}×` }))}
		/>
	);
}
