const assert = require('assert');
const { ZoneParser } = require('../src/parser');

const p = new ZoneParser();
const a = p.feed('2026/12/02 14:23:11 123456789 abc [INFO Client 1234] Generating level 3 area "G1_1" with seed 12345');
assert.deepStrictEqual(a, { type: 'generating', level: 3, areaId: 'G1_1', seed: '12345' });

const b = p.feed('2026/12/02 14:23:12 123456790 abc [DEBUG Client 1234] [SCENE] Set Source [Clearfell]');
assert.deepStrictEqual(b, { type: 'entered', name: 'Clearfell' });

assert.strictEqual(p.feed('2026/12/02 14:23:13 1 abc [INFO Client 1234] : Some other line.'), null);
console.log('parser ok');
