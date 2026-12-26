// Clicks through the test page in a real browser: check.mjs [name=value ...]
// BROWSER=chrome|firefox, BROWSER_PATH=<program>, SHOTS=<folder for screenshots>, BASE=<url of the page>
// HEADED=1 for a real window, which Firefox may need for WebGL.
// Needs puppeteer-core, and a server that answers range requests.

import puppeteer from 'puppeteer-core';

const firefox = process.env.BROWSER === 'firefox';
const base = process.env.BASE ?? 'http://127.0.0.1:8080/v/';
const query = new URLSearchParams({ recording: '/demos/supply-0.tv_84', map: 'supply', paks: '/files/', maps: '/files/' });
process.argv.slice(2).forEach((pair) => query.set(...pair.split(/=(.*)/s)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
	browser: firefox ? 'firefox' : 'chrome',
	executablePath: process.env.BROWSER_PATH ?? (firefox ? '/usr/bin/firefox' : '/usr/bin/chromium'),
	args: firefox ? [] : ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl-egl', '--mute-audio'],
	extraPrefsFirefox: { 'media.volume_scale': '0.0' },
	headless: !process.env.HEADED,
	defaultViewport: { width: 1600, height: 900 },
});
let failed = 0;
const check = (what, ok, detail = '') => {
	failed += ok ? 0 : 1;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};
try {
	const page = await browser.newPage();
	const log = [];
	page.on('pageerror', (e) => { log.push(String(e)); check('no page error', false, String(e)); });
	page.on('console', (m) => log.push(m.text()));
	const state = () => page.evaluate(() => viewer.state());
	const until = async (test, limit = 20000) => {
		const start = Date.now();
		for (let now; Date.now() - start < limit; await wait(20)) {
			now = await state();
			if (test(now)) return { ms: Date.now() - start, ...now };
		}
		return null;
	};
	const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
	const locked = () => page.evaluate(() => Boolean(document.pointerLockElement));
	const wake = async () => { await page.mouse.move(800, 300); await page.mouse.move(810, 310); await wait(200); }; // the bar goes when the mouse rests
	const press = async (name) => { await wake(); await page.click(`.etlp [aria-label="${name}"]`); };
	const setSpeed = async (speed) => {
		await press('Settings');
		await page.waitForSelector('.etlp-settings');
		await wait(200);
		for (const option of await page.$$('.etlp-settings button')) {
			if (await option.evaluate((e) => e.textContent) === `${speed}×`) {
				await option.click();
				return;
			}
		}
	};
	// clicks the timeline there, and says which moment that was
	const jumpTo = async (part) => {
		await wake();
		const { left, top, width } = await page.$eval('.etlp-timeline', (e) => e.getBoundingClientRect().toJSON());
		const x = Math.round(left + width * part);
		await page.mouse.click(x, top + 32);
		await page.mouse.move(810, 310);
		return ((x - left) / width) * (await state()).length;
	};

	const start = async () => {
		const begun = Date.now();
		const ready = await page.waitForFunction(() => window.viewer?.state().active, { timeout: 60000 }).catch(() => null);
		if (!ready) {
			console.log(log.slice(-25).join('\n'));
			throw new Error(`never played: ${await page.$eval('.etlp', (e) => e.innerText)}`);
		}
		return Date.now() - begun;
	};
	await page.evaluateOnNewDocument(() => {
		const { createGain } = AudioContext.prototype;
		AudioContext.prototype.createGain = function () {
			window.gainNode = createGain.call(this);
			window.tap = this.createAnalyser();
			gainNode.connect(tap);
			return gainNode;
		};
	});
	await page.goto(`${base}?${query}`);
	await page.waitForSelector('.etlp-accept');
	check('asks for the licence, downloads nothing before', await page.evaluate(() => !performance.getEntriesByType('resource').some((r) => r.name.includes('.pk3'))));
	await page.click('.etlp-accept');
	await wait(700);
	check('loading screen', await page.$eval('.etlp-cover', (e) => e.innerText.startsWith('Downloading')), await page.$eval('.etlp-cover', (e) => e.innerText));
	await shot('loading');
	console.log('     first start', await start(), 'ms');
	await wait(1500);
	await shot('start');

	const pace = await page.evaluate(async () => {
		const from = [performance.now(), viewer.state().time];
		await new Promise((r) => setTimeout(r, 4000));
		return (viewer.state().time - from[1]) / (performance.now() - from[0]);
	});
	// a server at 50 frames a second records every 40 or 60 ms, not every 50
	check('plays as fast as it was played', Math.abs(pace - 1) < 0.03, pace.toFixed(3));

	const players = (await page.evaluate(() => viewer.players())).filter((p) => p.team !== 'spectator');
	check('lists players', players.length > 1, `${players.length}`);
	const order = ['axis', 'allies'].flatMap((team) => players.filter((p) => p.team === team).map((p) => p.slot));
	const wanted = async () => { await wait(100); return (await state()).wanted; };
	const clickAround = async () => {
		const out = [];
		for (let i = 0; i <= order.length; i++) {
			// who is alive can change until the click, so both at once
			out.push(await page.evaluate((order) => {
				const at = order.indexOf(viewer.state().wanted);
				const others = order.map((_, i) => order[(at + i + 1) % order.length]);
				const due = others.find((slot) => viewer.debug.alive(slot)) ?? others[0];
				document.getElementById('canvas').click();
				return [due, viewer.state().wanted];
			}, order));
			await wait(100);
		}
		return out;
	};
	const clicked = await clickAround();
	check('clicks go through the players', clicked.every(([due, got]) => due === got) && new Set(clicked.map(([, got]) => got)).size > 2 && !(await locked()), clicked.map(([, got]) => got));
	const pressed = [];
	for (const key of ['F7', 'F12', 'F1', 'F5', 'F6']) {
		await page.keyboard.press(key);
		pressed.push(await wanted());
	}
	const [axis, allies] = ['axis', 'allies'].map((team) => players.filter((p) => p.team === team).map((p) => p.slot));
	check('F keys follow as the HUD numbers them', pressed.join() === [allies[0], allies[5] ?? axis[0], axis[0], axis[4], axis[5]].join(), pressed);

	await press('Player');
	await page.waitForSelector('.etlp-players');
	const lists = await page.$$eval('.etlp-players section', (all) => all.map((e) => [...e.querySelectorAll('button')].map((b) => [b.querySelector('.etlp-name').textContent, b.querySelector('.etlp-name span')?.style.color])));
	check('players by team, in colour', lists.every((l) => l.length) && lists.flat().length === players.length && new Set(lists.flat().map(([, c]) => c)).size > 1 && !lists.flat().some(([n]) => /\^\d/.test(n)), lists.flat().slice(0, 3));
	await shot('players');
	await page.click(`.etlp-players [data-slot="${players[0].slot}"]`);
	check('follows', await until((s) => s.slot === players[0].slot, 3000), players[0]);
	await wait(300);
	await shot('follow');
	// all of Axis wait to respawn here
	await page.evaluate(() => { viewer.pause(); viewer.seek(60200); });
	await wait(100);
	await until((s) => s.active);
	await wait(300);
	const up = (await clickAround()).map(([, got]) => got);
	check('clicks jump over the dead', up.length > 0 && up.every((slot) => allies.includes(slot)) && await page.evaluate((all) => all.every(viewer.debug.alive), up), up);
	await shot('over-the-dead');
	await page.evaluate((s) => { viewer.follow(s); viewer.play(); }, players[0].slot);
	// some recordings have a gap in the warmup; and nobody can follow who waits to respawn, as many do at 60 s
	await page.evaluate(() => viewer.seek(63000));
	await wait(100);
	await until((s) => s.active && s.time > 63000 && s.slot === players[0].slot);
	await page.keyboard.press('Space');
	await wait(500);
	const paused = await state();
	await wait(1000);
	check('Space pauses', paused.paused === 1 && !(await locked()) && Math.abs((await state()).time - paused.time) < 50, [paused.time, (await state()).time]);
	const switched = [];
	for (let i = 0; i < 4; i++) {
		const { wanted, time } = await state();
		await page.click('#canvas');
		const there = await until((s) => s.wanted !== wanted && s.slot === s.wanted, 1000);
		switched.push([there?.ms ?? 'never', (await state()).time - time]);
		await shot(`paused-player-${i}`);
	}
	check('changes player while paused, in the same moment', switched.every(([ms, moved]) => ms < 500 && moved === 0), switched);
	const board = () => page.screenshot({ clip: { x: 300, y: 100, width: 400, height: 200 }, encoding: 'base64' });
	const without = await board();
	await page.keyboard.down('Tab');
	await wait(300);
	const scores = await board();
	await shot('paused-scores');
	await page.keyboard.up('Tab');
	await wait(300);
	check('Tab shows the scores while paused, only while held', scores !== without && await board() === without);
	const { wanted: followed } = await state();
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await page.evaluate(() => {
		const canvas = document.getElementById('canvas');
		canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
		canvas.click();
	});
	check('the click that focuses the window changes nothing', (await state()).wanted === followed);
	await page.evaluate((s) => viewer.follow(s), players[0].slot);
	await until((s) => s.slot === players[0].slot, 1000);
	const resumed = await page.evaluate(async () => {
		const out = [];
		let last = viewer.state();
		document.querySelector('.etlp [aria-label=Play]').click();
		for (const start = performance.now(); performance.now() - start < 1000;) {
			await new Promise(requestAnimationFrame);
			const now = viewer.state();
			out.push(now.time - last.time);
			last = now;
		}
		return out;
	});
	check('plays on evenly after a pause', Math.min(...resumed) >= 0 && Math.max(...resumed) < 60 && (await state()).time > paused.time + 500, [Math.min(...resumed), Math.max(...resumed)]);

	for (const speed of [0.5, 2, 4, 8, 1]) {
		await setSpeed(speed);
		await wait(400);
		const rate = await page.evaluate(async () => {
			const [t, at] = [viewer.state().time, performance.now()];
			await new Promise((r) => setTimeout(r, 2500));
			return (viewer.state().time - t) / (performance.now() - at);
		});
		check(`speed ${speed}`, Math.abs(rate / speed - 1) < 0.1, rate.toFixed(2));
	}

	const { x, y } = await page.$eval('#canvas', (e) => ({ x: e.clientWidth / 2, y: e.clientHeight / 2 }));
	await page.mouse.move(x, y);
	const speeds = [];
	const speed = async () => { await wait(150); speeds.push(Math.round((await state()).speed * 10) / 10); };
	for (const deltaY of [-120, -120, 120]) { await page.mouse.wheel({ deltaY }); await speed(); }
	for (const key of ['Numpad8', 'Numpad4', 'Numpad2', 'Numpad5']) { await page.keyboard.press(key); await speed(); }
	check('wheel and number pad change the speed', speeds.join(' ') === '1.1 1.2 1.1 2.1 2 1 1', speeds);

	const view = async () => { await wait(400); return (await state()).origin; };
	const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
	let eyes, behind;
	for (const { slot } of players) {
		await page.evaluate((s) => { viewer.follow(s); viewer.play(); }, slot);
		await wait(400);
		await page.evaluate(() => viewer.pause());
		eyes = await view();
		await page.keyboard.press('Enter');
		behind = await view();
		if (apart(eyes, behind) > 30) break;
		await page.keyboard.press('Enter'); // the wounded are seen from outside as it is: another one
	}
	await shot('outside');
	for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
	const side = await view();
	await page.keyboard.press('Enter');
	const back = await view();
	check('Enter looks from outside, arrows turn', apart(eyes, behind) > 30 && apart(behind, side) > 20 && apart(eyes, back) < 1, [apart(eyes, behind), apart(behind, side), apart(eyes, back)].map(Math.round));
	await page.evaluate((s) => viewer.follow(s), players[0].slot);
	await page.evaluate(() => viewer.play());
	await page.keyboard.down('Tab');
	await wait(500);
	await shot('scores');
	await page.keyboard.up('Tab');

	const level = () => page.evaluate(async () => {
		const data = new Float32Array(2048);
		let most = 0;
		for (let i = 0; i < 20; i++) {
			tap.getFloatTimeDomainData(data);
			most = Math.max(most, ...data.map(Math.abs));
			await new Promise((r) => setTimeout(r, 50));
		}
		return most;
	});
	const heard = await level();
	const other = await browser.newPage();
	await other.bringToFront();
	await wait(600);
	const hidden = await page.evaluate(() => [document.visibilityState, viewer.state().time]);
	const quiet = await level();
	const later = (await state()).time;
	await page.bringToFront();
	await other.close();
	const steps = await page.evaluate(async () => {
		const out = [];
		for (let i = 0, last = viewer.state().time; i < 60; i++) {
			await new Promise(requestAnimationFrame);
			const { time } = viewer.state();
			out.push(time - last);
			last = time;
		}
		return out;
	});
	if (hidden[0] === 'hidden') {
		check('a hidden tab is silent and stands still, then goes on', heard > 0.001 && quiet < 0.0001 && later - hidden[1] < 50 && Math.max(...steps) < 100, { heard, quiet, moved: later - hidden[1], step: Math.max(...steps) });
	} else {
		console.log('     this browser does not hide tabs here');
	}

	await wake();
	await page.evaluate(() => {
		const slider = document.querySelector('[aria-label=Volume]');
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '0.2'); // past React's own
		slider.dispatchEvent(new Event('input', { bubbles: true }));
	});
	await wait(300);
	const loud = await page.evaluate(() => [gainNode.gain.value, gainNode.context.state]);
	check('volume', Math.abs(loud[0] - 0.2) < 0.01 && loud[1] === 'running', loud);

	// recorded off the main thread, which a jump holds
	const [during, after] = await page.evaluate(async () => {
		const { context } = gainNode;
		const code = `registerProcessor('loudest', class extends AudioWorkletProcessor {
			process([channels]) {
				this.port.postMessage([currentTime, Math.max(0, ...channels.map((c) => Math.max(...c.map(Math.abs))))]);
				return true;
			}
		})`;
		await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
		const recorder = new AudioWorkletNode(context, 'loudest');
		const heard = [];
		recorder.port.onmessage = ({ data }) => heard.push(data);
		gainNode.connect(recorder).connect(context.destination);
		const from = context.currentTime;
		viewer.seek(viewer.state().time + 60000);
		do { await new Promise(requestAnimationFrame); } while (!viewer.state().active);
		const landed = context.currentTime;
		await new Promise((r) => setTimeout(r, 2000));
		gainNode.disconnect(recorder);
		const loudest = (start, end) => Math.max(...heard.filter(([at]) => at > start && at < end).map(([, level]) => level));
		return [loudest(from + 0.15, landed - 0.05), loudest(landed, Infinity)];
	});
	check('a jump is silent, and the sound comes back', during < 0.001 && after > 0.001, [during, after]);

	const { length } = await state();
	check('knows the length', length > 60000, `${length}`);
	const watch = page.evaluate(() => new Promise((resolve) => {
		const seen = [];
		new MutationObserver(() => {
			const words = document.querySelector('.etlp-jump')?.textContent ?? 'gone';
			if (words === (seen.at(-1) ?? 'gone')) return;
			seen.push(words);
			if (words === 'gone') resolve(seen);
		}).observe(document.querySelector('.etlp'), { childList: true, subtree: true });
	}));
	for (const to of [0.5, 0.95, 0.9, 0.3, 0.97, 0.05]) {
		const target = Math.round(await jumpTo(to));
		await wait(50);
		const landed = await until((s) => s.active && Math.abs(s.time - target) < 3000);
		const back = landed && await until((s) => s.slot === players[0].slot, 5000);
		check(`jump to ${to}`, landed && landed.ms < 3000 && back, landed ? `${landed.ms} ms, off by ${landed.time - target}, player back after ${back?.ms}` : 'never');
	}
	const seen = await Promise.race([watch, wait(1000)]);
	check('a jump shows it too, and it goes', seen?.at(-1) === 'gone' && /Skipping to/.test(seen[0]), seen);
	await page.evaluate(() => viewer.pause());
	await page.evaluate((ms) => viewer.seek(ms), length / 2);
	await wait(100);
	await until((s) => s.active && s.slot === players[0].slot);
	await wait(1000);
	const still = await state();
	await wait(700);
	check('jump while paused stays paused', still.active && (await state()).time === still.time && still.slot === players[0].slot, still);
	await shot('paused-jump');
	await page.evaluate(() => viewer.play());

	const wallhack = () => {
		log.length = 0;
		return page.evaluate(() => viewer.debug.command('r_wallhack')).then(() => wait(200)).then(() => log.join('\n').match(/r_wallhack\W+is:\W*(\d)/)?.[1]);
	};
	await page.keyboard.press('KeyX');
	const on = await wallhack();
	await shot('wallhack');
	await page.keyboard.press('KeyX');
	const off = await wallhack();
	check('X shows players through walls, and again no more', on === '1' && off === '0', [on, off]);

	await page.keyboard.press('Enter');
	await wait(300);
	await page.keyboard.press('KeyF');
	check('free camera', await until((s) => s.slot === -1, 3000), await state());
	await wait(300);
	check('takes the mouse', await locked());
	await shot('camera-before');
	const fly = async (key) => {
		await page.keyboard.down(key);
		await wait(150);
		const heights = await page.evaluate(async () => {
			const out = [];
			for (const start = performance.now(); performance.now() - start < 250;) {
				await new Promise(requestAnimationFrame);
				out.push(viewer.state().origin[2]);
			}
			return out;
		});
		await page.keyboard.up(key);
		await wait(400);
		return heights.at(-1) - heights[0];
	};
	const look = async () => {
		await page.mouse.move(700, 400);
		await wait(100);
		const [, from] = (await state()).angles;
		if (firefox) { // its driver moves the mouse without saying how far
			await page.evaluate(() => { for (let i = 0; i < 10; i++) document.dispatchEvent(new MouseEvent('mousemove', { movementX: 20 })); });
		} else {
			await page.mouse.move(900, 400, { steps: 10 });
		}
		await wait(200);
		const turned = Math.abs((await state()).angles[1] - from);
		return Math.min(turned, 360 - turned);
	};
	const flights = async () => [await fly('Space'), await fly('KeyC'), await look()].map(Math.round);
	const flies = ([up, down, turned]) => up > 40 && down < -40 && turned > 5;
	const flown = await flights();
	check('flies up and down, turns with the mouse', flies(flown), flown);
	const hasMouse = () => page.waitForFunction(() => document.pointerLockElement, { timeout: 4000 }).then(() => true, () => false); // not at once after giving it back
	// from where a player looks, that player is the nearest, unless they are down
	const clicks = [];
	for (const { slot } of players.slice(1, 5)) {
		await page.evaluate((s) => viewer.follow(s), slot);
		await until((s) => s.slot === slot, 2500);
		await page.evaluate(() => viewer.pause()); // at once: the picture must still get there
		await wait(400);
		const seen = (await state()).slot;
		await page.keyboard.press('KeyF');
		const free = await hasMouse();
		await until((s) => s.slot === -1, 3000);
		await page.mouse.down();
		await page.mouse.up();
		clicks.push([seen, free && (await until((s) => s.slot >= 0, 3000))?.slot, await locked()]);
		await page.evaluate(() => viewer.play());
	}
	check('a click in it follows the nearest player', clicks.filter(([from, to, kept]) => from === to && !kept).length >= 2 && clicks.every(([, to]) => to >= 0), clicks);
	await page.evaluate((s) => viewer.follow(s), players[0].slot);
	await until((s) => s.slot === players[0].slot, 5000);
	await page.keyboard.press('KeyF');
	await until((s) => s.slot === -1, 3000);
	await hasMouse();
	await page.keyboard.press('KeyP');
	await wait(500);
	const held = (await state()).time;
	const frozen = await flights();
	check('flies while paused', flies(frozen) && (await state()).time === held, frozen);
	await shot('camera-paused');
	const place = (await state()).origin;
	await page.keyboard.press('KeyP');
	await until((s) => s.time > held);
	check('stays there when it plays on', apart(place, (await state()).origin) < 2 && (await state()).time > held);
	await page.evaluate(() => viewer.setSpeed(0.25));
	const slow = await flights();
	check('flies as fast in slow motion', flies(slow) && Math.abs(slow[0] / frozen[0] - 1) < 0.3, slow);
	await page.evaluate(() => viewer.setSpeed(1));
	await page.keyboard.press('KeyF');
	check('F goes back to the player', await until((s) => s.slot === players[0].slot, 3000) && !(await locked()));
	await page.evaluate(() => viewer.pause());
	await page.keyboard.press('KeyF');
	await wait(1500);
	const entered = await flights();
	check('F while paused', (await state()).slot === -1 && flies(entered), entered);
	await page.evaluate(() => viewer.play());
	await page.keyboard.down('KeyW');
	await wait(1200);
	await page.keyboard.up('KeyW');
	await page.mouse.move(700, 400);
	await page.mouse.move(900, 420, { steps: 10 });
	await wait(300);
	await shot('camera-after');
	await page.evaluate(() => document.exitPointerLock());
	await wait(200);
	check('mouse is back', !(await locked()));

	const cvar = async (name) => {
		log.length = 0;
		await page.evaluate((n) => viewer.debug.command(n), name);
		await wait(200);
		return log.join(' ').replace(/\^./g, '');
	};
	check('the free camera leaves the view from outside', /is:?\s*"?0/.test(await cvar('cg_thirdPerson')));
	const before = await state();
	await page.keyboard.press('Backquote');
	await wait(400);
	check('` opens the console', (await state()).console === 1);
	await page.keyboard.type('sensitivitx', { delay: 20 });
	await page.keyboard.press('Backspace');
	await page.keyboard.type('y 7.25', { delay: 20 });
	await wait(200);
	await shot('console');
	await page.keyboard.press('Enter');
	await wait(200);
	check('keys go to the console alone', (await state()).paused === before.paused);
	await page.keyboard.press('Backquote');
	await wait(200);
	check('` closes it', (await state()).console === 0);
	const names = await cvar('cg_shoutcastTeamNameRed');
	check('names the teams on their side', !query.has('teams') || names.includes(JSON.parse(query.get('teams')).find((t) => t.slots.includes(players[0].slot)).name.replace(/\^./g, '')), names.slice(0, 120));
	const typed = await cvar('sensitivity');
	check('a cvar typed there counts', /7\.25/.test(typed), typed.slice(0, 120));
	await page.evaluate(() => viewer.debug.command('bind F10 toggleconsole; bind h toggleconsole'));
	await wait(200);
	await page.keyboard.press('F10');
	await wait(200);
	check('a key bound to toggleconsole opens it', (await state()).console === 1);
	await page.keyboard.press('Escape');
	await wait(200);
	check('Esc closes it', (await state()).console === 0);
	await page.keyboard.press('KeyH');
	await wait(200);
	await page.keyboard.type('hh');
	await wait(200);
	check('a bound letter opens it, then types', (await state()).console === 1);
	await page.keyboard.press('Backquote');
	await page.evaluate(() => viewer.debug.command('unbind F10; set cl_consoleKeys "F9 0x7c"'));
	await wait(200);
	for (const key of ['F9', '|']) {
		await page.keyboard.press(key);
		await wait(200);
		const open = (await state()).console;
		await page.keyboard.press(key);
		await wait(200);
		check(`${key} in cl_consoleKeys opens and closes it`, open === 1 && (await state()).console === 0);
	}

	await page.setViewport({ width: 1200, height: 700 });
	await wait(1500);
	check('resizes', await page.evaluate(() => { const c = document.getElementById('canvas'); return c.width === c.clientWidth && c.height === c.clientHeight; }), await page.evaluate(() => [document.getElementById('canvas').width, document.getElementById('canvas').height]));
	await shot('resized');

	await page.evaluate((ms) => viewer.seek(ms), length + 60000);
	check('stops at the end', await until((s) => s.active && s.ended, 8000), await state());
	await page.evaluate(() => viewer.seek(1000));
	check('plays again after the end', await until((s) => s.active && !s.ended && s.time > 1500 && s.time < 20000, 8000), await state());
	console.log('     blocks read but not listed', await page.evaluate(() => viewer.debug.pak0.missed().length), 'of', await page.evaluate(() => viewer.debug.pak0.used().length));

	await wait(1200);
	await page.goto(`${base}?${query}&again`);
	console.log('     second start', await start(), 'ms');
	const kept = await cvar('sensitivity');
	check('remembers a cvar typed before', /is:?\s*"?7\.25/.test(kept), kept.slice(0, 120));
	check('remembers the volume', await page.evaluate(() => Math.abs(gainNode.gain.value - 0.2) < 0.01 && document.querySelector('[aria-label=Volume]').value === '0.2'));
	await page.evaluate(() => viewer.debug.command('sensitivity 3'));
	await page.keyboard.press('Backquote');
	await wait(300);
	await page.keyboard.press('ArrowUp');
	await wait(100);
	await shot('history');
	await page.keyboard.press('Enter');
	await wait(200);
	await page.keyboard.press('Backquote');
	const again = await cvar('sensitivity');
	check('up arrow brings back what was typed before', /is:?\s*"?7\.25/.test(again), again.slice(0, 120));
	const fetched = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /pk3$/.test(r.name) && !/engine|levelshots/.test(r.name) && r.transferSize > 100000).map((r) => r.name));
	check('second visit takes the paks from the browser', fetched.length === 0, fetched);
} catch (error) {
	check('ran to the end', false, String(error.stack));
} finally {
	await browser.close();
}
process.exit(failed ? 1 : 0);
