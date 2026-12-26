// The player on recordings that are still being written: check-live.mjs [recording=<path>] [next=<path>], in Chrome alone.
// The variables are those of check.mjs. The server at BASE has the game's files in /files/.
// WHOLE=<path> plays one from its beginning to its end instead, as fast as it was recorded.

import puppeteer from 'puppeteer-core';
import { createLive, serve } from './live.mjs';

const base = new URL(process.env.BASE ?? 'http://127.0.0.1:8080/v/');
const given = Object.fromEntries(process.argv.slice(2).map((pair) => pair.split(/=(.*)/s)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lives = new Map();
const server = serve(Number(process.env.PORT ?? 8087), base, lives);
await new Promise((resolve) => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await puppeteer.launch({
	executablePath: process.env.BROWSER_PATH ?? '/usr/bin/chromium',
	args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl-egl', '--mute-audio', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
	headless: !process.env.HEADED,
	defaultViewport: { width: 1280, height: 720 },
});
let failed = 0;
const check = (what, ok, detail = '') => {
	failed += ok ? 0 : 1;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};

async function open(options) {
	// a window of its own: a tab behind another stands still
	const page = await (await browser.createBrowserContext()).newPage();
	page.on('pageerror', (e) => check('no page error', false, String(e)));
	await page.goto(`${origin}${base.pathname}no-such-page`); // only for the origin
	await page.evaluate(() => localStorage.setItem('demo-viewer-license', 'accepted'));
	await page.setContent('<!DOCTYPE html><style>html, body { height: 100%; margin: 0 }</style><div id="here" style="position: fixed; inset: 0"></div>');
	const begun = Date.now();
	await page.evaluate(async (player, options) => {
		const { mountPlayer } = await import(player);
		window.told = [];
		window.player = mountPlayer(document.getElementById('here'), {
			paksUrl: '/files/',
			mapsUrl: '/files/',
			onReady: (viewer) => { window.viewer = viewer; },
			onChange: (now) => told.push(now),
			onPictureInPicture: () => { window.moved = true; },
			...options,
		});
	}, `${origin}${base.pathname}player.js`, options);
	const state = () => page.evaluate(() => viewer.state());
	const until = async (test, limit = 20_000) => {
		for (const start = Date.now(); Date.now() - start < limit; await wait(50)) {
			const now = await state();
			if (test(now)) return { ms: Date.now() - start, ...now };
		}
		return null;
	};
	await page.waitForFunction(() => window.viewer?.state().active && document.querySelector('.etlp-bar'), { timeout: 60_000 });
	return {
		page,
		state,
		until,
		loaded: Date.now() - begun,
		shot: (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }),
		words: (selector) => page.evaluate((selector) => document.querySelector(selector)?.textContent ?? '', selector),
		atLive: () => page.$eval('.etlp-live', (e) => e.getAttribute('aria-pressed') === 'true'),
		press: async (selector) => { await page.mouse.move(600, 300); await page.mouse.move(610, 310); await wait(200); await page.click(selector); },
	};
}
const item = (name, label) => ({ recording: `/live/${name}.tv_84`, live: true, label });
const behind = ({ length, time }) => length - time;

/** Joining late, a stream that drops, going back and to the live moment again. */
async function join() {
	const live = await createLive(given.recording, { from: 600 });
	lives.set('join', live);
	const { page, state, until, loaded, shot, words, atLive, press } = await open({ playlist: [item('join')] });
	const first = await until((s) => s.active && s.time > 500_000);
	check('joins late at the live moment, with some in hand', first && behind(first) > 10_000 && behind(first) < 22_000 && first.live === 1, [first?.time, first?.length]);
	console.log(`     there ${loaded + first.ms} ms after opening, ${Math.round(first.length / 60_000)} minutes in`);
	await wait(1000);
	check('says it is live', await atLive());
	await shot('live');
	const from = [Date.now(), await state()];
	await wait(12_000);
	const to = await state();
	const pace = (to.time - from[1].time) / (Date.now() - from[0]);
	check('plays on as it grows', Math.abs(pace - 1) < 0.05 && to.length > from[1].length + 8000, [pace.toFixed(3), to.length - from[1].length]);

	live.drop(true);
	await wait(8000);
	check('plays on through a short drop', !(await state()).waiting, behind(await state()));
	const dry = await until((s) => s.waiting, 25_000);
	await wait(1500);
	const still = await state();
	check('waits when the stream drops, and does not end', dry && still.waiting === 1 && !still.ended && Math.abs(still.time - dry.time) < 300 && /Waiting for more/.test(await words('.etlp-jump')), [dry?.time, still.time]);
	await shot('dropped');
	live.drop(false);
	const on = await until((s) => !s.waiting, 10_000);
	await wait(1500);
	check('goes on when it is back', on && (await state()).time > still.time + 1000 && (await words('.etlp-jump')) === '', on?.ms);

	await page.evaluate(() => { document.activeElement.blur(); viewer.pause(); });
	await wait(300);
	const paused = await state();
	await wait(3000);
	check('stays where it is paused while it grows', (await state()).time === paused.time && (await state()).length > paused.length);
	await page.evaluate(() => viewer.play());
	await press('.etlp-live');
	await wait(300);
	await until((s) => s.active);

	const jumped = Date.now();
	await page.evaluate(() => viewer.seek(60_000));
	await wait(200);
	const back = await until((s) => s.active);
	console.log(`     back to the first minute in ${Date.now() - jumped} ms`);
	await wait(1000);
	check('goes back, and says it is not live', Math.abs(back.time - 60_000) < 3000 && !(await atLive()), back.time);
	await press('.etlp-live');
	await wait(300);
	const again = await until((s) => s.active);
	await wait(1000);
	check('the Live button returns', behind(again) < 22_000 && await atLive(), behind(again));

	const caughtUp = [];
	for (const speed of [8, 16]) {
		await page.evaluate(() => viewer.pause());
		await wait(12_000);
		await page.evaluate((speed) => { viewer.play(); viewer.setSpeed(speed); }, speed);
		const caught = await until((s) => s.speed === 1, 10_000);
		await wait(1000);
		caughtUp.push([caught && behind(caught), (await state()).waiting]);
	}
	check('catches up at speed, and goes on at 1 without running out', caughtUp.every(([left, waiting]) => left > 8000 && left < 16_000 && !waiting), caughtUp);
	await press('.etlp [aria-label="Picture in picture"]');
	check('has the picture in picture button', await page.evaluate(() => window.moved === true));
	await page.close();
}

/** One map after another, while watching live. */
async function maps() {
	lives.set('one', await createLive(given.recording, { from: 60, until: 85 }));
	const { page, state, until, shot, words, atLive } = await open({ playlist: [item('one', 'First')], more: true });
	const ended = await until((s) => s.ended, 45_000);
	await wait(300);
	check('waits for the next map at the end of one', ended && !ended.live && await words('.etlp-next') === 'Waiting for the next map' && await atLive(), [ended?.time, await words('.etlp-next')]);
	await shot('next-map');
	const second = await createLive(given.next, { from: 10, until: 40 });
	lives.set('two', second);
	await page.evaluate((playlist) => player.setPlaylist(playlist, false), [item('one', 'First'), item('two', 'Second')]);
	const next = await page.waitForFunction(() => told.at(-1)?.item === 1 && viewer.state().active, { timeout: 20_000 }).then(() => state(), () => null);
	check('goes on with it by itself', next?.live === 1 && behind(next) < 22_000, next && [next.time, next.length]);
	const over = await until((s) => s.ended, 60_000);
	await wait(300);
	check('says when the match is over', over && await words('.etlp-next') === 'The match is over' && !(await page.$('.etlp-live')), await words('.etlp-next'));
	await shot('over');
	await page.close();
}

/** Someone who went back stays there when the next map starts. */
async function rewound() {
	lives.set('early', await createLive(given.recording, { from: 90, until: 100 }));
	const { page, state, until, atLive, press } = await open({ playlist: [item('early', 'First')], more: true, start: { time: 20_000 } });
	const begun = await until((s) => s.active && s.time > 19_000);
	check('begins where asked', begun && begun.time < 26_000, begun?.time);
	lives.set('late', await createLive(given.next, { from: 40 }));
	await page.evaluate((playlist) => player.setPlaylist(playlist, true), [item('early', 'First'), item('late', 'Second')]);
	await wait(12_000);
	const now = await state();
	check('stays in the map while the next is live', (await page.evaluate(() => told.at(-1).item)) === 0 && now.time > 28_000 && now.time < 45_000 && !(await atLive()), now.time);
	await press('.etlp-live');
	const there = await page.waitForFunction(() => told.at(-1)?.item === 1 && viewer.state().active, { timeout: 20_000 }).then(() => state(), () => null);
	check('the Live button goes to the next map', there && behind(there) < 22_000 && there.live === 1, there && [there.time, there.length]);
	await page.close();
}

/** From the first second of a map to its last. */
async function whole() {
	lives.set('whole', await createLive(process.env.WHOLE, { from: 5 }));
	const { page, state, until } = await open({ playlist: [item('whole')] });
	const begun = Date.now();
	let waits = 0;
	let was = 0;
	const watch = setInterval(async () => {
		const { waiting } = await state().catch(() => ({}));
		waits += waiting && !was ? 1 : 0;
		was = waiting;
	}, 500);
	const ended = await until((s) => s.ended, 60 * 60_000);
	clearInterval(watch);
	check('a whole map plays to its end', ended && ended.length - ended.time < 500, [Math.round((Date.now() - begun) / 1000), ended?.time, ended?.length]);
	check('without running out', waits <= 1, waits);
	await page.close();
}

const ran = await Promise.allSettled(process.env.WHOLE ? [whole()] : [join(), maps(), rewound()]);
for (const { status, reason } of ran) {
	if (status === 'rejected') {
		check('ran to the end', false, String(reason.stack));
	}
}
await browser.close();
process.exit(failed ? 1 : 0);
