// The names and score the HUD shows for Axis and Allies. Which team plays
// which side is read from where its players are, so the names follow a swap.

const CVARS = { axis: 'cg_shoutcastTeamNameRed', allies: 'cg_shoutcastTeamNameBlue' };
const SCORES = { axis: 'cg_shoutcastTeamScoreRed', allies: 'cg_shoutcastTeamScoreBlue' };
export const TEAM_CVARS = [...Object.values(CVARS), ...Object.values(SCORES)];

// back to white after a name: the HUD prints the score in the colour it ended on
const quoted = (name) => `"${name.replace(/["\n\r;]/g, '')}^7"`;

/** @param {{ name: string, score?: number, slots: number[] }[]} teams the two of the match */
export function createTeams(teams, command) {
	let told = '';
	/** @param players as viewer.players() has them */
	return (players) => {
		if (teams.length !== 2) {
			return;
		}
		const sides = new Map(players.map(({ slot, team }) => [slot, { axis: 1, allies: -1 }[team] ?? 0]));
		const [first, second] = teams.map(({ slots }) => slots.reduce((sum, slot) => sum + (sides.get(slot) ?? 0), 0));
		if (first === second) {
			return; // nobody there yet
		}
		const [axis, allies] = first > second ? teams : [...teams].reverse();
		const commands = Object.entries({ axis, allies }).flatMap(([side, { name, score = 0 }]) => [`set ${CVARS[side]} ${quoted(name)}`, `set ${SCORES[side]} ${Number(score)}`]);
		if (commands.join() !== told) {
			told = commands.join();
			commands.forEach(command);
		}
	};
}
