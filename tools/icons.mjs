import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const out = 'dist/icons/';
mkdirSync(out, { recursive: true });
const sources = ['logo.svg', ...readdirSync('assets/tray').filter((f) => f.endsWith('.svg')).map((f) => 'tray/' + f)];
for (const path of sources) {
  const svg = new Resvg(readFileSync('assets/' + path), { fitTo: { mode: 'width', value: path.startsWith('logo') ? 256 : 32 } });
  writeFileSync(out + path.split('/').pop().replace('.svg', '.png'), svg.render().asPng());
}
