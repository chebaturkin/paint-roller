import { cp, mkdir, rm, writeFile } from 'node:fs/promises';

const mode = process.argv[2] ?? 'demo';
if (!['demo', 'serverless'].includes(mode)) throw new Error('Режим сборки должен быть demo или serverless.');

const fromRoot = (path) => new URL(`../${path}`, import.meta.url);
const dist = fromRoot('dist');
await rm(dist, { recursive: true, force: true });
await cp(fromRoot('public'), dist, { recursive: true });
await cp(fromRoot('tgcloud/lib/engine.js'), fromRoot('dist/game/engine.js'));
await mkdir(fromRoot('dist/hold'), { recursive: true });
await cp(fromRoot('tgcloud/lib/impression-rules.js'), fromRoot('dist/hold/rules.js'));
if (mode === 'serverless') {
  await writeFile(fromRoot('dist/game/runtime.js'), "export const transport = 'serverless';\n");
}
await mkdir(fromRoot('dist/assets'), { recursive: true });
const fonts = ['manrope', 'bitter'];
await Promise.all([
  ...fonts.flatMap((font) => {
    const source = `node_modules/@fontsource-variable/${font}`;
    return [
      ...['cyrillic', 'latin'].map((subset) => {
        const name = `${font}-${subset}-wght-normal.woff2`;
        return cp(fromRoot(`${source}/files/${name}`), fromRoot(`dist/assets/${name}`));
      }),
      cp(fromRoot(`${source}/LICENSE`), fromRoot(`dist/assets/${font}-OFL.txt`))
    ];
  }),
  writeFile(fromRoot('dist/.nojekyll'), '')
]);
