// node test/seed-icon.test.js — SEED 아이콘: 앱이 쓰는 path 와 단독 SVG 파일이 같은 도형인지
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Icon = require('../src/seed-icon.js');

const svg = fs.readFileSync(path.join(__dirname, '../assets/icons/seed.svg'), 'utf8');
const d = /<path[^>]* d="([^"]+)"/.exec(svg)[1], vb = /viewBox="([^"]+)"/.exec(svg)[1];
assert.strictEqual(d, Icon.PATH, 'assets/icons/seed.svg 와 src/seed-icon.js 의 path 가 같아야 한다');
assert.strictEqual(vb, `0 0 ${Icon.WIDTH} ${Icon.HEIGHT}`);
assert.ok(/^M[\d.,\- C L]+Z$/.test(Icon.PATH) && Icon.PATH.endsWith('Z'), '닫힌 path');
const nums = Icon.PATH.match(/-?\d+(\.\d+)?/g).map(Number);
assert.ok(Math.min(...nums) > -3 && Math.max(...nums) < 130, 'viewBox 에서 크게 벗어나는 좌표 없음');
assert.ok(!/<(script|image|style)|on\w+=/i.test(svg), '단순한 SVG (script / 외부 image 없음)');
console.log('seed-icon: ok');
