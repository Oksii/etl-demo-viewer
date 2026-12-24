import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDemoCommand } from './commands.ts';

describe('parseDemoCommand', () => {
	it('takes a command however it is prefixed', () => {
		const ff = { does: 'skip', ms: 30_000 };
		for (const line of ['ff 30', '.ff 30', '/ff 30', '/tv ff 30', ' .FF  30 '])
			assert.deepEqual(parseDemoCommand(line), ff);
	});

	it('goes back', () => {
		const back = { does: 'skip', ms: -90_000 };
		for (const line of ['rew 90', 'rewind 1:30', 'skip -90', 'ff -1:30'])
			assert.deepEqual(parseDemoCommand(line), back);
	});

	it('seeks, pauses and sets the speed', () => {
		assert.deepEqual(parseDemoCommand('seek 12:30'), {
			does: 'seek',
			ms: 750_000,
		});
		assert.deepEqual(parseDemoCommand('.pause'), { does: 'toggle' });
		assert.deepEqual(parseDemoCommand('timescale 0.5'), {
			does: 'speed',
			speed: 0.5,
		});
	});

	it('refuses the rest', () => {
		for (const line of ['', '.', 'hello', 'ff', 'ff x', 'seek -5', 'speed 0'])
			assert.equal(parseDemoCommand(line), null);
	});
});
