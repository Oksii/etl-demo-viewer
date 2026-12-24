// Plays players' demos on the test page: check-player.mjs recording=<url> [recording=<url> ...]
// The variables are those of check.mjs. FAILS=<reason> if they should be refused.

import puppeteer from 'puppeteer-core';

const firefox = process.env.BROWSER === 'firefox';
const base = process.env.BASE ?? 'http://127.0.0.1:8080/v/';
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

async function play(recording) {
	const page = await browser.newPage();
	const log = [];
	page.on('console', (m) => log.push(m.text()));
	await page.evaluateOnNewDocument(() => { localStorage.setItem('demo-viewer-license', 'accepted'); });
	await page.goto(`${base}?${new URLSearchParams({ recording, paks: '/files/', maps: '/files/' })}`);
	const state = () => page.evaluate(() => viewer.state());
	const until = async (test, limit = 10000) => {
		const start = Date.now();
		for (let now; Date.now() - start < limit; await wait(20)) {
			now = await state();
			if (test(now)) return { ms: Date.now() - start, ...now };
		}
		return null;
	};
	const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${recording.replace(/.*\/|\.dm_84/g, '')}-${name}.png` });

	await page.waitForFunction(() => window.viewer?.state().active || document.querySelector('[role=alert]'), { timeout: 60000 });
	const message = await page.evaluate(() => document.querySelector('[role=alert]')?.textContent ?? '');
	if (process.env.FAILS) {
		check('is refused', message.includes(process.env.FAILS), message);
		return;
	}
	if (message) {
		throw new Error(`${message}\n${log.slice(-15).join('\n')}`);
	}
	const { length, wanted: player } = await state();
	check('plays from the player\'s eyes', length > 5000 && player >= 0, { length, player });
	await wait(1000);
	await shot('start');
	for (const to of [0.5, 0.9, 0.2, 0, 0.7]) {
		const target = Math.round(length * to);
		await page.evaluate((ms) => viewer.seek(ms), target);
		await wait(50);
		const landed = await until((s) => s.active);
		await wait(700);
		const moved = (await state()).time - landed.time;
		check(`jump to ${to}`, landed.ms < 2000 && Math.abs(landed.time - target) < 500 && Math.abs(moved - 700) < 150, `${landed.ms} ms, off by ${landed.time - target}, then ${moved} ms`);
	}
	await shot('jumped');

	await page.evaluate(() => viewer.pause());
	await wait(200);
	await page.evaluate((ms) => viewer.seek(ms), length * 0.3);
	await wait(500);
	const still = await state();
	await wait(500);
	check('jump while paused stays paused', (await state()).time === still.time && Math.abs(still.time - length * 0.3) < 100);
	await page.setViewport({ width: 1200, height: 700 });
	await wait(1000);
	await page.evaluate(() => viewer.play());
	await wait(500);
	await page.evaluate(() => viewer.seek(0));
	await wait(500);
	check('keeps the new size after a jump back', await page.evaluate(() => { const c = document.getElementById('canvas'); return c.width === c.clientWidth && c.height === c.clientHeight; }));
	await shot('resized');

	for (const speed of length > 60000 ? [0.5, 2, 4, 8, 16] : [0.5, 2]) {
		await page.evaluate((v) => viewer.setSpeed(v), speed);
		await wait(200);
		const rate = await page.evaluate(async () => {
			const [t, at] = [viewer.state().time, performance.now()];
			await new Promise((r) => setTimeout(r, 1500));
			return (viewer.state().time - t) / (performance.now() - at);
		});
		check(`speed ${speed}`, Math.abs(rate / speed - 1) < 0.1, rate.toFixed(2));
	}

	await page.evaluate(() => viewer.setSpeed(1));
	await page.keyboard.press('KeyF');
	await until((s) => s.wanted === -1);
	const from = (await state()).origin;
	await page.keyboard.down('Space');
	await wait(500);
	await page.keyboard.up('Space');
	const { origin, wanted, angles } = await state();
	await page.evaluate(() => { for (let i = 0; i < 10; i++) document.dispatchEvent(new MouseEvent('mousemove', { movementX: 20 })); });
	await wait(200);
	const turned = Math.abs((await state()).angles[1] - angles[1]);
	await shot('camera');
	await page.click('#canvas');
	await wait(300);
	check('the mouse turns the free camera', Math.min(turned, 360 - turned) > 5, turned.toFixed(1));
	check('free camera, and a click goes back', wanted === -1 && Math.hypot(...origin.map((v, i) => v - from[i])) > 20 && (await state()).wanted === player);

	await page.evaluate((ms) => viewer.seek(ms), length + 60000);
	check('stops at the end', await until((s) => s.active && s.ended), await state());
	await page.evaluate((ms) => { viewer.seek(ms); viewer.setSpeed(16); }, Math.max(0, length - 20000));
	await wait(500);
	check('at 16x too', await until((s) => s.active && s.ended), await state());
	await page.evaluate(() => { viewer.setSpeed(1); viewer.seek(1000); });
	check('plays again after the end', await until((s) => s.active && !s.ended && s.time > 1500 && s.time < 10000));
}

/** With somebody else's binds and mouse. */
async function playBound(recording) {
	const binds = [['i', '+forward'], ['F', '+moveright'], ['MOUSE2', '+moveup'], ['g', '+activate'], ['SHIFT', '+sprint'], ['o', 'toggleconsole'], ['q', 'pausedemo'], ['u', 'fastforward 5'], ['h', 'timescale 0.5'], ['ENTER', '+scores']];
	const page = await browser.newPage();
	await page.evaluateOnNewDocument(() => { localStorage.setItem('demo-viewer-license', 'accepted'); });
	await page.goto(`${base}?${new URLSearchParams({ recording, binds: JSON.stringify(binds), config: 'data:,set sensitivity "10"', paks: '/files/', maps: '/files/' })}`);
	const state = () => page.evaluate(() => viewer.state());
	await page.waitForFunction(() => window.viewer?.state().active, { timeout: 60000 });
	const press = async (key) => { await page.keyboard.press(key); await wait(300); return state(); };
	const before = await state();
	const skipped = await press('KeyU');
	check('bound: fastforward', skipped.time - before.time > 4500 && skipped.time - before.time < 7000, skipped.time - before.time);
	check('bound: timescale', (await press('KeyH')).speed === 0.5);
	check('bound: pausedemo', Boolean((await press('KeyQ')).paused) && !(await press('KeyQ')).paused);
	check('bound: toggleconsole', Boolean((await press('KeyO')).console) && !(await press('Backquote')).console); // an o is typed in it
	check('bound: F is no longer the free camera', (await press('KeyF')).wanted >= 0);
	check('bound: +activate is', (await press('KeyG')).wanted === -1);
	const flown = async (down, up) => {
		const from = (await state()).origin;
		await down();
		await wait(400);
		await up();
		await wait(100);
		return (await state()).origin.map((v, i) => v - from[i]);
	};
	const key = (name) => flown(() => page.keyboard.down(name), () => page.keyboard.up(name));
	const up = await flown(() => page.mouse.down({ button: 'right' }), () => page.mouse.up({ button: 'right' }));
	const ahead = await key('KeyI');
	const right = await key('KeyF');
	const across = Math.abs(ahead[0] * right[0] + ahead[1] * right[1]) / Math.hypot(...ahead) / Math.hypot(...right);
	check('bound: flies with them', up[2] > 20 && Math.hypot(...ahead) > 20 && Math.hypot(...right) > 20 && across < 0.2, { up, ahead, right });
	const { angles } = await state();
	await page.evaluate(() => { for (let i = 0; i < 10; i++) document.dispatchEvent(new MouseEvent('mousemove', { movementX: 20 })); });
	await wait(200);
	const turned = Math.abs((await state()).angles[1] - angles[1]);
	check('bound: turns by the sensitivity', Math.abs(Math.min(turned, 360 - turned) - 200 * 10 * 0.022) < 1, turned.toFixed(1));
}

try {
	const recordings = process.argv.slice(2).map((pair) => pair.replace(/^recording=/, ''));
	// one at a time: a tab in the background gets no frames, and waits
	for (const recording of recordings) {
		await play(recording);
	}
	if (!process.env.FAILS) {
		await playBound(recordings[0]);
	}
} catch (error) {
	check('ran to the end', false, String(error.stack));
}
await browser.close();
process.exit(failed ? 1 : 0);
