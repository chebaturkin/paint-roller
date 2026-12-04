import { cp, mkdir, rm, writeFile } from 'node:fs/promises';

const fromRoot = (path) => new URL(`../${path}`, import.meta.url);
const dist = fromRoot('dist');
await rm(dist, { recursive: true, force: true });
await cp(fromRoot('public'), dist, { recursive: true });
await cp(fromRoot("tgcloud/lib/engine.js"), fromRoot("dist/game/engine.js"));
await mkdir(fromRoot('dist/assets'), { recursive: true });
const font = 'node_modules/@fontsource-variable/manrope/';
await Promise.all([
  ...['cyrillic', 'latin'].map((subset) => {
    const name = `manrope-${subset}-wght-normal.woff2`;
    return cp(fromRoot(`${font}files/${name}`), fromRoot(`dist/assets/${name}`));
  }),
  cp(fromRoot(`${font}LICENSE`), fromRoot('dist/assets/manrope-OFL.txt')),
  writeFile(fromRoot('dist/.nojekyll'), '')
]);
