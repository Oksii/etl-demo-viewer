// Bundles the interface into dist/: player.js, player.css and the licences of what is in them.

import { build } from 'esbuild';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const { metafile } = await build({
	entryPoints: ['src/player.tsx', 'src/player.css'],
	outdir: 'dist',
	bundle: true,
	minify: true,
	format: 'esm',
	target: ['chrome111', 'firefox128', 'safari16.4'],
	loader: { '.cfg': 'text', '.dat': 'text' },
	define: { 'process.env.NODE_ENV': '"production"' },
	legalComments: 'none',
	metafile: true,
});

const packages = new Set(
	Object.keys(metafile.inputs).flatMap((path) => path.match(/.*node_modules\/(?:@[^/]+\/)?[^/]+/) ?? []),
);
const licences = [];
for (const folder of [...packages].sort()) {
	const file = (await readdir(folder)).find((name) => /^licen[cs]e/i.test(name));
	if (!file) {
		throw new Error(`${folder} has no licence file`);
	}
	const { name, version } = JSON.parse(await readFile(`${folder}/package.json`, 'utf8'));
	licences.push(`${name} ${version}\n\n${(await readFile(`${folder}/${file}`, 'utf8')).trim()}\n`);
}
await writeFile('dist/player-licences.txt', licences.join(`\n${'-'.repeat(70)}\n\n`));
