// A plain page to try the viewer with. gibhub has its own.
// ?recording=<url>&map=<name>[&config=<url>][&hud=<url>][&paks=<url>&maps=<url>]

import { coloredName } from './names.js';
import { createViewer, LICENSE_URL } from './viewer.js';

const query = new URLSearchParams(location.search);
const canvas = document.getElementById('canvas');
const message = document.getElementById('message');
const hint = document.getElementById('hint');
const bar = document.getElementById('bar').elements;
const loading = document.getElementById('loading');
const text = async (url) => (await fetch(url)).text();
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

function showLoading(stage, loaded, total) {
	const bar = loading.querySelector('progress');
	loading.hidden = false;
	loading.classList.toggle('jump', stage === 'jump');
	document.getElementById('stage-name').textContent = { download: 'Downloading game files', map: `Loading ${query.get('map')}`, jump: `Going to ${clock(loaded)}` }[stage];
	document.getElementById('amount').textContent = stage === 'download' ? `${Math.round(loaded / 1e6)} of ${Math.round(total / 1e6)} MB` : '';
	if (stage === 'download' && total) {
		bar.max = total;
		bar.value = loaded;
	} else {
		bar.removeAttribute('value');
	}
}

function showMessage(what) {
	loading.hidden = true;
	message.textContent = what;
}

async function acceptLicense() {
	if (localStorage.etlLicense === 'accepted') {
		return;
	}
	message.innerHTML = '<p>The viewer uses the original game files of Wolfenstein: Enemy Territory, free under id Software’s licence.</p><p><a target="_blank">Read the licence</a></p><button>Accept and watch</button>';
	message.querySelector('a').href = LICENSE_URL;
	await new Promise((resolve) => message.querySelector('button').addEventListener('click', resolve, { once: true }));
	localStorage.etlLicense = 'accepted';
}

try {
	bar.volume.value = localStorage.etlVolume ?? 0.5;
	await acceptLicense();
	message.textContent = '';
	showLoading('download', 0, 0);
	const viewer = await createViewer({
		canvas,
		recording: query.get('recording'),
		map: query.get('map'),
		licenseAccepted: true,
		config: query.has('config') ? await text(query.get('config')) : '',
		hud: query.has('hud') ? await text(query.get('hud')) : '',
		volume: Number(bar.volume.value),
		paksUrl: query.get('paks') ?? undefined,
		mapsUrl: query.get('maps') ?? undefined,
		onLoading: showLoading,
		onError: (error) => showMessage(error.message),
		onLog: (line) => console.log(line),
	});
	window.viewer = viewer;
	control(viewer);
} catch (error) {
	showMessage(error.message);
	throw error;
}

function control(viewer) {
	let dragging = false;
	let list = '';
	let target = null; // a jump under way
	const seek = (ms) => {
		target = Math.max(0, ms);
		showLoading('jump', target);
		viewer.seek(target);
	};
	const toggle = () => {
		if (viewer.state().paused) {
			viewer.play();
		} else {
			viewer.pause();
		}
	};
	bar.play.onclick = toggle;
	// clicked, not reached with Tab: the keys are the viewer's again
	document.getElementById('bar').addEventListener('click', (event) => event.detail && !event.target.matches('select') && event.target.blur());
	bar.time.oninput = () => { dragging = true; bar.clock.value = clock(bar.time.value); };
	bar.time.onchange = () => { dragging = false; seek(Number(bar.time.value)); };
	bar.speed.onchange = () => { viewer.setSpeed(Number(bar.speed.value)); bar.speed.blur(); };
	bar.volume.oninput = () => { viewer.setVolume(Number(bar.volume.value)); localStorage.etlVolume = bar.volume.value; };
	const lists = document.getElementById('players');
	bar.player.onclick = () => { lists.hidden = !lists.hidden; bar.player.blur(); };
	document.addEventListener('pointerdown', (event) => {
		if (!event.target.closest('#players, [name=player]')) {
			lists.hidden = true;
		}
	});
	const showPlayers = (players, wanted) => {
		const followed = players.find(({ slot }) => slot === wanted);
		bar.player.replaceChildren(followed ? coloredName(followed.name) : 'Follow a player');
		for (const list of lists.children) {
			list.querySelector('div').replaceChildren(...players.filter(({ team }) => team === list.dataset.team).map(({ slot, name }) => {
				const button = document.createElement('button');
				button.type = 'button';
				button.dataset.slot = slot;
				button.ariaPressed = slot === wanted;
				button.append(coloredName(name));
				button.onclick = () => { viewer.follow(slot); lists.hidden = true; button.blur(); };
				return button;
			}));
		}
	};
	bar.camera.onclick = () => viewer.freeCamera();
	bar.full.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
	document.addEventListener('pointerlockchange', () => { hint.hidden = !document.pointerLockElement; });
	canvas.addEventListener('click', () => {
		if (viewer.state().wanted < 0) {
			viewer.freeCamera();
		} else {
			toggle();
		}
	});
	addEventListener('keydown', (event) => {
		const state = viewer.state();
		if (event.target.matches('select') || event.ctrlKey || event.altKey || event.metaKey) {
			return;
		}
		const action = {
			Space: toggle,
			ArrowLeft: () => seek((target ?? state.time) - 15_000),
			ArrowRight: () => seek((target ?? state.time) + 15_000),
		}[event.code];
		if (action) {
			event.preventDefault();
			action();
		}
	});

	const refresh = () => {
		const state = viewer.state();
		if (state.active) {
			loading.hidden = true;
			target = null;
			bar.time.max = state.length;
			if (!dragging) {
				bar.time.value = state.time;
				bar.clock.value = `${clock(state.time)} / ${clock(state.length)}`;
			}
			const players = viewer.players().filter(({ team }) => team !== 'spectator');
			const now = JSON.stringify([players, state.wanted]);
			if (now !== list) {
				list = now;
				showPlayers(players, state.wanted);
			}
			if (document.activeElement !== bar.speed) {
				const speed = String(Number(state.speed.toFixed(2)));
				if (![...bar.speed.options].some(({ value }) => value === speed)) {
					bar.speed.querySelector('[data-own]')?.remove(); // set with the wheel
					bar.speed.append(new Option(`${speed}x`, speed));
					bar.speed.lastChild.dataset.own = '';
				}
				bar.speed.value = speed;
			}
		}
		bar.play.textContent = state.paused || state.ended ? 'Play' : 'Pause';
		requestAnimationFrame(refresh);
	};
	refresh();
}
