// A plain page to try the player with: a small use of mountPlayer.
// ?recording=<url>[&map=<name>][&config=<url>][&hud=<url>][&binds=<json>][&teams=<json>][&rounds=<json>][&events=<json>][&paks=<url>&maps=<url>]

import { mountPlayer } from './player.js';

const query = new URLSearchParams(location.search);
const text = async (name) => (query.has(name) ? (await fetch(query.get(name))).text() : undefined);
const json = (name) => JSON.parse(query.get(name) ?? '[]');

window.player = mountPlayer(document.body, {
	playlist: [{
		recording: query.get('recording'),
		map: query.get('map') ?? undefined,
		teams: json('teams'),
		rounds: json('rounds'),
		events: json('events'),
	}],
	config: await text('config'),
	hud: await text('hud'),
	binds: json('binds'),
	paksUrl: query.get('paks') ?? undefined,
	mapsUrl: query.get('maps') ?? undefined,
	onReady: (viewer) => { window.viewer = viewer; },
	onChange: (now) => { window.now = now; },
	onLog: (line) => console.log(line),
});
