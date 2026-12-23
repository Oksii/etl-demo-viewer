// Player names in their own colours, as the game draws them.

// g_color_table in q_math.c, picked by the character after ^
const COLORS = [
	'#000000', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#00ffff', '#ff00ff', '#ffffff',
	'#ff8000', '#808080', '#bfbfbf', '#bfbfbf', '#008000', '#808000', '#000080', '#800000',
	'#804000', '#ff991a', '#008080', '#800080', '#0080ff', '#8000ff', '#3399cc', '#ccffcc',
	'#006633', '#ff0033', '#b31a1a', '#993300', '#cc9933', '#999933', '#ffffbf', '#ffff80',
];

/** @returns {HTMLSpanElement} */
export function coloredName(name) {
	const element = document.createElement('span');
	let color = COLORS[7];
	for (const [, code, text] of name.matchAll(/(?:\^([^^]))?((?:[^^]|\^(?=\^|$))*)/g)) {
		color = code ? COLORS[(code.charCodeAt(0) - 48) & 31] : color;
		if (text) {
			const part = document.createElement('span');
			part.style.color = color;
			part.textContent = text;
			element.append(part);
		}
	}
	return element;
}
