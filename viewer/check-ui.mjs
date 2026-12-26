// What a site does with mountPlayer, in a page whose own styles are in the way, and on a phone held both ways.
// check-ui.mjs [name=value ...], in Chrome alone. The variables are those of check.mjs.

import { readFile } from 'node:fs/promises';
import puppeteer, { KnownDevices } from 'puppeteer-core';

const base = process.env.BASE ?? 'http://127.0.0.1:8080/v/';
const given = { next: '/demos/m-etl_adlernest.tv_84', recording: '/demos/supply-0.tv_84', map: 'supply', paks: '/files/', maps: '/files/', ...Object.fromEntries(process.argv.slice(2).map((pair) => pair.split(/=(.*)/s))) };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
	executablePath: process.env.BROWSER_PATH ?? '/usr/bin/chromium',
	args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl-egl', '--mute-audio'],
	headless: !process.env.HEADED,
	defaultViewport: { width: 1600, height: 900 },
});
let failed = 0;
const check = (what, ok, detail = '') => {
	failed += ok ? 0 : 1;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};
const STYLES = `html, body { height: 100%; margin: 0 } #here { position: fixed; inset: 0 }
	button { background: lime; padding: 40px; font-size: 40px; text-transform: uppercase } button:hover { background: lime }
	input { width: 500px; border: 9px solid lime } p, h2, dl, dt, dd { margin: 50px; color: lime } img, canvas, svg { max-width: 50px }`;

async function open({ movable = false, ...options }, device) {
	const page = await browser.newPage();
	page.on('pageerror', (e) => check('no page error', false, String(e)));
	if (device) {
		await page.emulate(device);
	}
	const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
	await page.goto(`${base}no-such-page`); // only for the origin
	await page.evaluate(() => localStorage.setItem('demo-viewer-license', 'accepted'));
	await page.setContent(`<!DOCTYPE html><style>${STYLES}</style><div id="here"></div><button id="own">own</button>`);
	await page.evaluate(async (base, given, options, movable) => {
		const { mountPlayer } = await import(`${base}player.js`);
		window.told = [];
		window.cards = new Set();
		window.lines = [];
		window.player = mountPlayer(document.getElementById('here'), {
			// known only when its turn comes
			playlist: [{ label: 'First', load: async () => ({ recording: given.recording, map: given.map, rounds: [{ number: 1, startMs: 30_000, endMs: 600_000 }] }) }],
			paksUrl: given.paks,
			mapsUrl: given.maps,
			back: { href: '/back', label: 'Back there' },
			onReady: (viewer) => { window.viewer = viewer; },
			onChange: (now) => told.push(now),
			onLog: (line) => lines.push(line),
			renderPreview: (element, ms, wide) => {
				cards.add(element);
				element.textContent = `card ${Math.round(ms)} ${wide}`;
			},
			...(movable && { onPictureInPicture: () => {} }),
			...options,
		});
	}, base, given, options, movable);
	await page.waitForFunction(() => window.viewer?.state().active && document.querySelector('.etlp-bar'), { timeout: 60000 });
	await wait(500);
	return { page, shot };
}

async function desk() {
	const { page, shot } = await open({});
	const time = await page.evaluate(() => viewer.state().time);
	check('begins a little before the first round', time > 26_000 && time < 40_000, time);
	const styles = await page.evaluate(() => {
		const of = (selector) => getComputedStyle(document.querySelector(selector));
		const icon = of('.etlp [aria-label=Pause]');
		return [icon.width, icon.padding, icon.textTransform, of('.etlp canvas').width, of('.etlp-volume input').width, of('#own').backgroundColor];
	});
	check('neither page nor player styles the other', styles.join() === '32px,0px,none,1600px,96px,rgb(0, 255, 0)', styles);
	check('has the link back', await page.$eval('.etlp-back', (e) => e.pathname === '/back' && e.textContent === 'Back there'));

	const [first] = (await page.evaluate(() => viewer.players())).filter(({ team }) => team === 'axis');
	await page.evaluate((slot) => {
		viewer.follow(slot);
		player.update(0, { playerNames: { [slot]: '^1Red^7Name' }, events: [{ ms: 60_000, team: 0, kind: 'kill' }, { ms: 90_000, team: 1, kind: 'objective' }] });
	}, first.slot);
	await wait(300);
	check('takes names and events that come later', await page.evaluate(() => document.querySelector('[aria-label=Player]').textContent === 'RedName'
		&& document.querySelector('.etlp-kills .etlp-team-0').getAttribute('d') !== '' && document.querySelectorAll('.etlp-objective.etlp-team-1').length === 1
		&& document.querySelectorAll('.etlp-round').length === 1));

	const { left, top, width } = await page.$eval('.etlp-timeline', (e) => e.getBoundingClientRect().toJSON());
	await page.mouse.move(810, 310); // the bar is gone by now
	await wait(200);
	const cards = [];
	for (const part of [0.3, 0.6]) {
		await page.mouse.move(left + width * part, top + 32);
		await wait(100);
		cards.push(await page.$eval('.etlp-preview', (e) => e.textContent));
	}
	await shot('preview');
	await page.mouse.move(800, 300);
	await wait(100);
	const gone = !(await page.$('.etlp-preview'));
	await page.mouse.move(left + width * 0.5, top + 32);
	await wait(100);
	const { length } = await page.evaluate(() => viewer.state());
	check('the page fills the card, always the same element', gone && cards.every((text, i) => Math.abs(text.split(' ')[1] - length * [0.3, 0.6][i]) < 3000 && text.endsWith('false')) && await page.evaluate(() => window.cards.size === 1), cards);

	await page.mouse.click(left + width * 0.5, top + 32);
	await page.waitForFunction((ms) => told.some(({ time }) => Math.abs(time - ms) < 3000), { timeout: 8000 }, length * 0.5).catch(() => {});
	const told = await page.evaluate(() => window.told.at(-1));
	check('tells the page where it is', told.item === 0 && Math.abs(told.time - length * 0.5) < 6000 && told.slot === first.slot, told);

	await page.keyboard.press('KeyT');
	await page.waitForSelector('.etlp-prompt input');
	await page.keyboard.type('nonsense');
	await page.keyboard.press('Enter');
	const refused = await page.$eval('.etlp-prompt input', (e) => e.getAttribute('aria-invalid'));
	await shot('prompt');
	await page.$eval('.etlp-prompt input', (e) => e.select());
	await page.keyboard.type('speed 2');
	await page.keyboard.press('Enter');
	await wait(300);
	check('takes typed commands, and no nonsense', refused === 'true' && !(await page.$('.etlp-prompt')) && await page.evaluate(() => viewer.state().speed === 2));

	await page.mouse.move(810, 310);
	await wait(200);
	await page.click('.etlp [aria-label=Keys]');
	await wait(300);
	await shot('keys');
	check('lists the keys', await page.$eval('.etlp-keys', (e) => /Free camera/.test(e.textContent) && e.getBoundingClientRect().top >= 0));
	await page.keyboard.press('Escape');
	await page.click('.etlp [aria-label="Full screen"]');
	await wait(500);
	await page.click('.etlp [aria-label=Speed]');
	await wait(300);
	check('popups show in full screen too', await page.evaluate(() => document.fullscreenElement?.contains(document.querySelector('[role=option]'))));
	await page.evaluate(() => document.exitFullscreen());
	await page.evaluate(() => player.unmount());
	check('goes without a trace', await page.evaluate(() => document.getElementById('here').childElementCount === 0));
	await page.close();
}

async function phone(name, device) {
	const { page, shot } = await open({ start: { time: 100_000 } }, device);
	const inside = () => page.evaluate(() => [...document.querySelectorAll('.etlp button, .etlp-timeline')].every((e) => {
		const { left, right, bottom } = e.getBoundingClientRect();
		return left >= 0 && right <= innerWidth && (bottom <= innerHeight || e.closest('.etlp-below'));
	}));
	const time = await page.evaluate(() => viewer.state().time);
	check(`${name}: begins where asked`, Math.abs(time - 100_000) < 5000, time);
	check(`${name}: everything is on the screen`, await inside());
	await shot(name);
	const { x, y } = await page.$eval('.etlp-picture', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width * 0.75, y: r.top + r.height * 0.4 }; });
	const before = await page.evaluate(() => viewer.state().time);
	await page.touchscreen.tap(x, y);
	await page.touchscreen.tap(x, y);
	await wait(100);
	await page.waitForFunction(() => viewer.state().active, { timeout: 10000 });
	const skipped = await page.evaluate(() => viewer.state().time) - before;
	check(`${name}: two taps go on 15 s`, skipped > 13_000 && skipped < 20_000, skipped);
	const camera = '.etlp [aria-label="Free camera"], .etlp-view';
	if (!(await page.$eval('.etlp-bar', (e) => getComputedStyle(e).pointerEvents !== 'none'))) {
		await page.touchscreen.tap(x, y);
		await wait(500);
	}
	await page.tap(camera);
	await page.waitForSelector('.etlp-fly', { timeout: 5000 });
	await wait(500);
	check(`${name}: the stick is on the screen`, await page.$eval('.etlp-fly', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));
	await shot(`${name}-camera`);
	const height = () => page.evaluate(() => viewer.state().origin[2]);
	const from = await height();
	const up = await page.$eval('.etlp [aria-label=Up]', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + 26, y: r.top + 26 }; });
	const finger = await page.touchscreen.touchStart(up.x, up.y);
	await wait(400);
	await finger.end();
	check(`${name}: flies up`, await height() - from > 20, await height() - from);
	await page.close();
}

/** Put in a corner of the page, still with a mouse. */
async function small() {
	const { page, shot } = await open({ movable: true });
	const bar = async (width) => {
		await page.setViewport({ width, height: Math.round(width * 9 / 16) });
		await wait(300);
		await page.mouse.move(width / 2, 60);
		await page.mouse.move(width / 2 + 10, 70);
		await wait(300);
		return page.evaluate(() => {
			const seen = [...document.querySelectorAll('.etlp-bar .etlp-row > *')].filter((e) => e.offsetWidth > 0);
			return { labels: seen.map((e) => e.getAttribute('aria-label')).filter(Boolean), fits: seen.every((e) => e.getBoundingClientRect().right <= innerWidth), desk: !!document.querySelector('.etlp-desk') };
		});
	};
	const corner = await bar(440);
	await shot('small');
	check('small it keeps the few that matter', corner.fits && corner.desk && corner.labels.join() === 'Pause,Picture in picture,Full screen', corner);
	const middle = await bar(840);
	await shot('middle');
	check('with more room there are more', middle.fits && middle.labels.length > 3 && !middle.labels.includes('Speed'), middle);
	await page.close();
}

/** From the end of one map to the next, by the card and by the list. */
async function list() {
	const rounds = [{ number: 1, startMs: 40_000, endMs: 300_000 }];
	const { page, shot } = await open({
		start: { item: 1 },
		playlist: [
			{ recording: given.recording, map: given.map, label: 'First', rounds },
			{ recording: given.next, label: 'Second', rounds },
			{ recording: given.recording, map: given.map, label: 'Third', rounds },
		],
	});
	const now = () => page.evaluate(() => ({ ...viewer.state(), map: document.querySelector('[aria-label=Map]').textContent }));
	const until = (item) => page.waitForFunction((item) => told.at(-1)?.item === item && viewer.state().active, { timeout: 30000 }, item);
	const jump = async (ms) => {
		await page.evaluate((ms) => viewer.seek(ms), ms);
		await wait(200);
		await page.waitForFunction(() => viewer.state().active, { timeout: 10000 });
	};
	const end = async () => {
		await jump((await now()).length);
		await page.waitForFunction(() => viewer.state().ended, { timeout: 10000 });
		await wait(300);
		return page.evaluate(() => document.querySelector('.etlp-next')?.textContent ?? '');
	};
	const wake = async () => { // the bar goes when the mouse rests
		await page.mouse.move(800, 300);
		await page.mouse.move(810, 310);
		await wait(200);
	};
	await wake();
	await page.click('.etlp [aria-label="Full screen"]');
	const second = await now();
	check('begins with the map asked for', second.map === 'Second' && Math.abs(second.time - 37_000) < 5000, [second.map, second.time]);

	const offer = await end();
	await shot('next');
	check('at the end offers the next', /^Next map: Third in (10|9) s/.test(offer), offer);
	await page.click('.etlp-next .etlp-select');
	await wait(300);
	const cancelled = !(await page.$('.etlp-next'));
	await jump(60_000);
	await wait(500);
	check('goes when cancelled, and is back at the next end', cancelled && (await end()) !== '');
	await page.click('.etlp-next .etlp-accept');
	await until(2);
	const third = await now();
	check('Play now goes on to it', third.map === 'Third' && third.length !== second.length && Math.abs(third.time - 37_000) < 5000, [third.map, third.time, third.length]);
	check('still in full screen', await page.evaluate(() => document.fullscreenElement !== null));
	const last = await end();
	check('offers nothing after the last', last === '', last);

	await wake();
	await page.click('.etlp [aria-label=Map]');
	await page.waitForSelector('[role=option]');
	await wait(200);
	await (await page.$$('[role=option]'))[0].click();
	await until(0);
	check('the list goes to any of them', (await now()).map === 'First');
	await jump(200_000);
	const { time, wanted } = await now();
	const back = await page.waitForFunction(() => viewer.state().slot === viewer.state().wanted, { timeout: 2000 }).then(() => true, () => false);
	check('jumps in it too', Math.abs(time - 200_000) < 3000 && wanted >= 0 && back, [time, wanted]);
	await end();
	const ended = Date.now();
	await until(1);
	check('left alone the next starts by itself', Date.now() - ended > 8000 && (await now()).map === 'Second', Date.now() - ended);
	await page.close();
}

/** The visitor's own config and HUD, on and off. */
async function look() {
	const hud = (await readFile(new URL('ui/src/broadcast-hud.dat', import.meta.url), 'utf8')).replaceAll('Shoutcaster_copy', 'Mine');
	const { page, shot } = await open({ start: { time: 100_000 }, settings: 'set sensitivity "7"', own: { config: 'set cg_fov "75"\nset cg_bobbing "0.5"', hud, huds: ['Mine'], pickedHud: 'Mine' } });
	const cvars = async () => {
		const names = ['cg_fov', 'cg_bobbing', 'cg_shoutcasterHud', 'sensitivity'];
		await page.evaluate((names) => { lines.length = 0; names.forEach((name) => viewer.debug.command(name)); }, names);
		await wait(400);
		const said = (await page.evaluate(() => lines.join('\n'))).replace(/\^./g, '');
		return names.map((name) => said.match(new RegExp(`"${name}" is: ?"([^"]*)"`))?.[1]).join();
	};
	const choose = async (label) => {
		await page.mouse.move(800, 300);
		await page.mouse.move(810, 310);
		await wait(200);
		await page.click('.etlp [aria-label="Config and HUD"]');
		await wait(300);
		await shot(`look-${label}`);
		await page.evaluate((label) => [...document.querySelectorAll('.etlp-look button')].find((e) => e.textContent === label).click(), label);
		await wait(200);
		await page.waitForFunction(() => viewer.state().active, { timeout: 15000 });
		await wait(700);
	};
	const own = await cvars();
	check('begins with their own config and HUD', own === '75,0.5,Mine,7', own);
	await page.evaluate(() => viewer.pause());
	const before = await page.evaluate(() => viewer.state());
	await choose('Default config');
	const usual = await cvars();
	check('goes without the config', usual === '94,0,Mine,7', usual);
	const after = await page.evaluate(() => viewer.state());
	check('stays at the moment, on the player and paused', Math.abs(after.time - before.time) < 500 && after.wanted === before.wanted && after.paused, [before.time, after.time]);
	await choose('Default HUD');
	const none = await cvars();
	check('goes without the HUD', none === '94,0,Shoutcaster_copy,7', none);
	await choose('My config');
	const again = await cvars();
	check('takes the config back', again === '75,0.5,Shoutcaster_copy,7', again);
	await choose('Mine');
	const both = await cvars();
	check('takes the HUD back', both === '75,0.5,Mine,7', both);
	const kept = await page.evaluate(() => [localStorage.getItem('demo-viewer-own-config'), localStorage.getItem('demo-viewer-own-hud'), localStorage.getItem('etl-viewer-console') ?? '']);
	check('keeps the choice, and none of it as typed in the console', kept[0] === 'on' && kept[1] === 'Mine' && !/cg_fov|cg_bobbing|cg_shoutcasterHud/.test(kept[2]), kept);
	await page.close();
}

const runs = [desk(), phone('upright', KnownDevices['iPhone 13']), phone('sideways', KnownDevices['iPhone 13 landscape'])];
const ran = [...await Promise.allSettled(runs), ...await Promise.allSettled([list()]), ...await Promise.allSettled([look(), small()])];
for (const { status, reason } of ran) {
	if (status === 'rejected') {
		check('ran to the end', false, String(reason.stack));
	}
}
await browser.close();
process.exit(failed ? 1 : 0);
