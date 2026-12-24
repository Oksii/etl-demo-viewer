import { useState } from 'react';
import { type DemoCommand, parseDemoCommand } from './commands.ts';

/** The chat's line, for commands: there is nobody to chat with. */
export function Prompt({ onCommand, onClose }: { onCommand: (command: DemoCommand) => void; onClose: () => void }) {
	const [line, setLine] = useState('');
	const [refused, setRefused] = useState(false);
	return (
		<form
			className="etlp-prompt"
			onSubmit={(e) => {
				e.preventDefault();
				const command = parseDemoCommand(line);
				if (!command && line.trim()) {
					setRefused(true);
					return;
				}
				if (command) onCommand(command);
				onClose();
			}}
		>
			<input
				className="etlp-input"
				autoFocus
				aria-label="Command"
				autoComplete="off"
				spellCheck={false}
				value={line}
				aria-invalid={refused}
				onChange={(e) => {
					setLine(e.target.value);
					setRefused(false);
				}}
				onKeyDown={(e) => {
					if (e.key === 'Escape') onClose();
				}}
				onBlur={onClose}
			/>
			<p className="etlp-small">ff 30, rew 30, seek 12:30, speed 2, pause</p>
		</form>
	);
}
