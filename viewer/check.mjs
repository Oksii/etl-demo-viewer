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
	const set = (name, value, type = 'change') => page.evaluate((name, value, type) => {
		const control = document.getElementById('bar').elements[name];
		control.value = value;
		control.dispatchEvent(new Event(type));
	}, name, value, type);

	const start = async () => {
		const begun = Date.now();
		const ready = await page.waitForFunction(() => window.viewer?.state().active, { timeout: 60000 }).catch(() => null);
		if (!ready) {
			console.log(log.slice(-25).join('\n'));
			throw new Error(`never played: ${await page.$eval('#message', (e) => e.textContent)}`);
		}
		return Date.now() - begun;
	};
	await page.evaluateOnNewDocument(() => {
		const { createGain } = AudioContext.prototype;
		AudioContext.prototype.createGain = function () {
			return (window.gainNode = createGain.call(this));
		};
	});
	await page.goto(`${base}?${query}`);
	await page.waitForSelector('#message button');
	check('asks for the licence, downloads nothing before', await page.evaluate(() => !performance.getEntriesByType('resource').some((r) => r.name.includes('.pk3'))));
	await page.click('#message button');
	await wait(700);
	check('loading screen', await page.$eval('#loading', (e) => !e.hidden), await page.$eval('#loading', (e) => e.innerText));
	await shot('loading');
	console.log('     first start', await start(), 'ms');
	await wait(1500);
	await shot('start');

	const players = (await page.evaluate(() => viewer.players())).filter((p) => p.team !== 'spectator');
	check('lists players', players.length > 1, `${players.length}`);
	await page.click('#canvas');
	check('a click pauses and leaves the mouse alone', (await state()).paused === 1 || (await state()).wanted < 0, await state());
	check('mouse is free', !(await locked()) || (await state()).wanted < 0);
	if (await locked()) await page.evaluate(() => document.exitPointerLock());
	await page.evaluate(() => viewer.play());

	await set('player', String(players[0].slot));
	check('follows', await until((s) => s.slot === players[0].slot, 3000), players[0]);
	await wait(300);
	await shot('follow');
	await page.click('#canvas');
	await wait(500);
	const paused = await state();
	await wait(1000);
	check('click pauses', paused.paused === 1 && !(await locked()) && Math.abs((await state()).time - paused.time) < 50, [paused.time, (await state()).time]);
	await page.click('[name=play]');
	await wait(1000);
	check('button plays', (await state()).time > paused.time + 500);

	// some recordings have a gap in the warmup
	await page.evaluate(() => viewer.seek(60000));
	await wait(100);
	await until((s) => s.active && s.time > 60000);
	for (const speed of [0.5, 2, 4, 8, 1]) {
		await set('speed', String(speed));
		await wait(400);
		const rate = await page.evaluate(async () => {
			const [t, at] = [viewer.state().time, performance.now()];
			await new Promise((r) => setTimeout(r, 2500));
			return (viewer.state().time - t) / (performance.now() - at);
		});
		check(`speed ${speed}`, Math.abs(rate / speed - 1) < 0.1, rate.toFixed(2));
	}

	await set('volume', '0.2', 'input');
	await wait(300);
	const loud = await page.evaluate(() => [gainNode.gain.value, gainNode.context.state]);
	check('volume', Math.abs(loud[0] - 0.2) < 0.01 && loud[1] === 'running', loud);

	const { length } = await state();
	check('knows the length', length > 60000, `${length}`);
	const watch = page.evaluate(() => new Promise((resolve) => {
		const seen = [];
		const box = document.getElementById('loading');
		new MutationObserver(() => {
			seen.push(box.hidden ? 'gone' : box.innerText.trim());
			if (box.hidden) resolve(seen);
		}).observe(box, { attributes: true });
	}));
	for (const to of [0.5, 0.95, 0.9, 0.3, 0.97, 0.05]) {
		const target = Math.round(length * to);
		await set('time', String(target));
		await wait(50);
		const landed = await until((s) => s.active && Math.abs(s.time - target) < 3000);
		const back = landed && await until((s) => s.slot === players[0].slot, 5000);
		check(`jump to ${to}`, landed && landed.ms < 3000 && back, landed ? `${landed.ms} ms, off by ${landed.time - target}, player back after ${back?.ms}` : 'never');
	}
	const seen = await Promise.race([watch, wait(1000)]);
	check('a jump shows it too, and it goes', seen?.at(-1) === 'gone' && /Going to/.test(seen[0]), seen);
	await page.evaluate(() => viewer.pause());
	await page.evaluate((ms) => viewer.seek(ms), length / 2);
	await wait(4000);
	const still = await state();
	await wait(700);
	check('jump while paused stays paused', still.active && (await state()).time === still.time && still.slot === players[0].slot, still);
	await shot('paused-jump');
	await page.evaluate(() => viewer.play());

	await page.click('[name=camera]');
	check('free camera', await until((s) => s.slot === -1, 3000), await state());
	await wait(300);
	check('takes the mouse', await locked());
	await shot('camera-before');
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

	await page.goto(`${base}?${query}&again`);
	console.log('     second start', await start(), 'ms');
	const fetched = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /pk3$/.test(r.name) && !/engine/.test(r.name) && r.transferSize > 100000).map((r) => r.name));
	check('second visit takes the paks from the browser', fetched.length === 0, fetched);
} catch (error) {
	check('ran to the end', false, String(error.stack));
} finally {
	await browser.close();
}
process.exit(failed ? 1 : 0);
