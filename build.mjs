// src/main.js 를 번들링해서 src/template.html 에 인라인 → index.html (외부 의존성 없는 단일 파일)
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const out = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  write: false,
});
const js = out.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const html = readFileSync('src/template.html', 'utf8').replace('/*__GAME__*/', () => js);
writeFileSync('index.html', html);
console.log(`index.html 생성 (${(html.length / 1024).toFixed(0)} KB)`);
