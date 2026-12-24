// g_color_table in q_math.c, picked by the character after ^
// prettier-ignore
const COLORS = [
	'#000000', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#00ffff', '#ff00ff', '#ffffff',
	'#ff8000', '#808080', '#bfbfbf', '#bfbfbf', '#008000', '#808000', '#000080', '#800000',
	'#804000', '#ff991a', '#008080', '#800080', '#0080ff', '#8000ff', '#3399cc', '#ccffcc',
	'#006633', '#ff0033', '#b31a1a', '#993300', '#cc9933', '#999933', '#ffffbf', '#ffff80',
];

/** A player's name in its own colours, as the game draws them. */
export function ColoredName({ name }: { name: string }) {
	let color: string | undefined; // the text's, for a name without any
	return (
		<span className="etlp-name">
			{[...name.matchAll(/(?:\^([^^]))?((?:[^^]|\^(?=\^|$))*)/g)].map(([, code, text], i) => {
				if (code) color = COLORS[(code.charCodeAt(0) - 48) & 31];
				return text ? (
					<span key={i} style={{ color }}>
						{text}
					</span>
				) : null;
			})}
		</span>
	);
}
