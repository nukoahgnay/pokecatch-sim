#!/usr/bin/env node
// 将 src/template.html + src/style.css + src/game-data.json + src/engine.js + src/modes.js + src/advisor.js + src/app.js
// 打包成单个完全离线、双击即可运行的 index.html

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, 'src');
const OUT = path.join(__dirname, 'index.html');

const tpl = fs.readFileSync(path.join(SRC, 'template.html'), 'utf8');
const css = fs.readFileSync(path.join(SRC, 'style.css'), 'utf8');
const dataJson = fs.readFileSync(path.join(SRC, 'game-data.json'), 'utf8');
const engineJs = fs.readFileSync(path.join(SRC, 'engine.js'), 'utf8');
const modesJs = fs.readFileSync(path.join(SRC, 'modes.js'), 'utf8');
const advisorJs = fs.readFileSync(path.join(SRC, 'advisor.js'), 'utf8');
const predictorJs = fs.readFileSync(path.join(SRC, 'predictor.js'), 'utf8');
const appJs = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');

const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script');

const html = tpl
  .replace('/*__INLINE_STYLE__*/', () => css)
  .replace('/*__INLINE_DATA__*/', () => `window.PC_GAME_DATA = ${safeScript(dataJson)};`)
  .replace('/*__INLINE_ENGINE__*/', () => safeScript(engineJs))
  .replace('/*__INLINE_MODES__*/', () => safeScript(modesJs))
  .replace('/*__INLINE_ADVISOR__*/', () => safeScript(advisorJs))
  .replace('/*__INLINE_PREDICTOR__*/', () => safeScript(predictorJs))
  .replace('/*__INLINE_APP__*/', () => safeScript(appJs));

fs.writeFileSync(OUT, html, 'utf8');
const kb = (fs.statSync(OUT).size / 1024).toFixed(1);
console.log(`[build] 已生成独立离线 HTML: ${OUT} (${kb} KB)`);
