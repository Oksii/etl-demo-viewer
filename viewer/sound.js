// The game's sound output.
//
// SDL plays sound through a ScriptProcessorNode, which runs on the page's main
// thread and keeps two whole buffers ahead: with buffers large enough to
// survive a busy frame (2048 samples) a shot was heard some 90 ms late. Here
// SDL gets a stand-in for that node. An AudioWorklet plays, off the main
// thread, and asks for the next small block as soon as it has used one.

const BLOCK = 512; // ~11 ms
const AHEAD = 3; // blocks kept ready, ~32 ms: rides out a slow frame

// The game mixes ahead into a ring and only moves on when it runs a frame. In a
// hidden tab it gets hardly any, and the ring would play over and over.
const STALLED_MS = 250;

class WorkletProcessor {
	onaudioprocess = null;

	constructor(context, channels, game) {
		const channelData = Array.from({ length: channels }, () => new Float32Array(BLOCK));
		const event = {
			outputBuffer: { numberOfChannels: channels, length: BLOCK, getChannelData: (channel) => channelData[channel] },
		};
		this.node = new AudioWorkletNode(context, 'etjs-sound', {
			numberOfInputs: 0,
			outputChannelCount: [channels],
			processorOptions: { ahead: AHEAD },
		});
		let wanted = 0;
		const deliver = () => {
			// SDL takes the first call as "sound is on" and stops trying to turn it on
			if (context.state !== 'running' || !game.steady || performance.now() - game.lastFrame > STALLED_MS) {
				return;
			}
			for (; wanted > 0 && this.onaudioprocess; wanted--) {
				this.onaudioprocess(event);
				this.node.port.postMessage(channelData);
			}
		};
		this.node.port.onmessage = ({ data: blocks }) => {
			wanted += blocks;
			deliver();
		};
		const events = [[context, 'statechange'], [game, 'awake']];
		events.forEach(([target, type]) => target.addEventListener(type, deliver));
		this.stopListening = () => events.forEach(([target, type]) => target.removeEventListener(type, deliver));
	}

	connect(destination) {
		this.node.connect(destination);
	}

	disconnect() {
		this.onaudioprocess = null;
		this.stopListening();
		this.node.port.postMessage('stop');
		this.node.disconnect();
	}
}

/**
 * An audio context for the engine whose output runs through our own gain node,
 * so the page can set the volume at any time. (SDL resumes a suspended context on every
 * click, so suspending it is not enough.)
 * @returns {Promise<object>} samples is the buffer size SDL has to use
 */
export async function createSound() {
	const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
	if (!Context) {
		return { sdl: {}, samples: 2048, setVolume() {}, setQuiet() {}, frame() {}, close() {} };
	}
	if (navigator.audioSession) {
		navigator.audioSession.type = 'playback'; // or an iPhone's silent switch mutes it
	}
	const context = new Context({ latencyHint: 'interactive' });
	const gain = context.createGain();
	gain.gain.value = 1;
	gain.connect(context.destination);

	const game = Object.assign(new EventTarget(), { lastFrame: 0, steady: false });
	let worklet = false;
	try {
		await context.audioWorklet.addModule(new URL('sound-worklet.js', import.meta.url));
		worklet = true;
	} catch (error) {
		console.info('sound runs on the main thread:', error?.message ?? error);
	}

	// iPhones only let sound start when a finger is lifted (SDL tries when it lands)
	let playing = true;
	for (const type of ['touchend', 'click']) {
		addEventListener(type, () => {
			if (playing && context.state !== 'running') {
				context.resume().catch(() => {});
			}
		}, { passive: true });
	}

	const proxy = new Proxy(context, {
		get(target, key) {
			if (key === 'destination') {
				return gain;
			}
			if (key === 'createScriptProcessor' && worklet) {
				return (size, inputs, outputs) => new WorkletProcessor(target, outputs, game);
			}
			if (key === 'close') {
				return async () => {}; // the sound restarts with the same one
			}
			const value = Reflect.get(target, key, target);
			return typeof value === 'function' ? value.bind(target) : value;
		},
		set(target, key, value) {
			return Reflect.set(target, key, value, target);
		},
	});
	let volume = 1;
	let quiet = false;
	const apply = () => gain.gain.setTargetAtTime(quiet ? 0 : volume, context.currentTime, 0.015);
	return {
		// SDL forgets its context when the sound restarts, and would make its own
		sdl: Object.defineProperty({}, 'audioContext', { get: () => proxy, set() {}, enumerable: true }),
		samples: worklet ? BLOCK : 2048,
		setVolume(value) {
			volume = Math.min(1, Math.max(0, value));
			apply();
		},
		/** Silence while paused, when looping sounds would go on, and during a jump. */
		setQuiet(on) {
			quiet = on;
			apply();
		},
		/** Tell it of every frame the game runs. */
		frame() {
			const now = performance.now();
			// Firefox still gives a hidden tab a frame now and then: wait for the second
			const steady = now - game.lastFrame <= STALLED_MS;
			const woke = steady && !game.steady;
			Object.assign(game, { lastFrame: now, steady });
			if (woke) {
				game.dispatchEvent(new Event('awake'));
			}
		},
		close() {
			playing = false;
			context.close().catch(() => {});
		},
	};
}
