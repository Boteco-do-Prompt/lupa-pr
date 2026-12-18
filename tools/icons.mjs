import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const out = 'dist/icons/';
mkdirSync(out, { recursive: true });

const render = (file, size) => new Resvg(readFileSync('assets/' + file), { fitTo: { mode: 'width', value: size } }).render().asPng();

for (const file of readdirSync('assets/tray').filter((f) => f.endsWith('.svg'))) writeFileSync(out + file.replace('.svg', '.png'), render('tray/' + file, 64));

writeFileSync(out + 'logo.png', render('logo.svg', 512));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoImages = icoSizes.map((size) => render('logo.svg', size));
const icoHeader = Buffer.alloc(6 + 16 * icoSizes.length);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(icoSizes.length, 4);
let offset = icoHeader.length;
icoSizes.forEach((size, i) => {
  const entry = 6 + i * 16;
  icoHeader.writeUInt8(size >= 256 ? 0 : size, entry);
  icoHeader.writeUInt8(size >= 256 ? 0 : size, entry + 1);
  icoHeader.writeUInt16LE(1, entry + 4);
  icoHeader.writeUInt16LE(32, entry + 6);
  icoHeader.writeUInt32LE(icoImages[i].length, entry + 8);
  icoHeader.writeUInt32LE(offset, entry + 12);
  offset += icoImages[i].length;
});
writeFileSync(out + 'logo.ico', Buffer.concat([icoHeader, ...icoImages]));

const icnsTypes = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
];
const icnsChunks = icnsTypes.map(([type, size]) => {
  const png = render('logo.svg', size);
  const head = Buffer.alloc(8);
  head.write(type, 0, 'ascii');
  head.writeUInt32BE(png.length + 8, 4);
  return Buffer.concat([head, png]);
});
const icnsHead = Buffer.alloc(8);
icnsHead.write('icns', 0, 'ascii');
icnsHead.writeUInt32BE(8 + icnsChunks.reduce((n, c) => n + c.length, 0), 4);
writeFileSync(out + 'logo.icns', Buffer.concat([icnsHead, ...icnsChunks]));
