const assert = require('assert');
const path = require('path');
const { buildDamage, buildBases, loadData } = require('../src/weapons');
const { specToVks } = require('../src/inputHelper');
const { parsePage } = require('../src/weaponUpdater');

const AXE = `Item Class: One Hand Axes
Rarity: Magic
Hard Hook Axe of the Wind
--------
Physical Damage: 12-30 (augmented)
Fire Damage: 5-10 (augmented)
Critical Hit Chance: 5.00%
Attacks per Second: 1.45 (augmented)
--------
Requires: Level 4, 8 Str, 8 Dex
--------
Adds 3 to 5 Fire Damage (rune)`;

// ----- damage -----
const d = buildDamage(AXE);
assert.strictEqual(d.min, '17');
assert.strictEqual(d.max, '40');
assert.strictEqual(d.avg, '28.5');
assert.strictEqual(d.dps, '41.3');
assert.strictEqual(d.aps, '1.45');
assert.deepStrictEqual(d.rows.map((r) => r.pct), ['74%', '26%']);
assert.deepStrictEqual(d.groups.map((g) => g.type), ['Physical', 'Elemental']);
assert.strictEqual(d.runes.length, 1);
assert.strictEqual(buildDamage('Item Class: Body Armours\nRarity: Normal\nPlate Vest\n--------\nArmour: 30'), null);
// one damage line: no redundant Physical/Elemental split
assert.deepStrictEqual(buildDamage('Item Class: Bows\nPhysical Damage: 10-20\nAttacks per Second: 1.2').groups, []);

// ----- bases (uses the bundled CSV files) -----
const data = loadData(path.join(__dirname, 'nonexistent'), path.join(__dirname, '..', 'data'));
const b = buildBases(AXE, data);
assert.strictEqual(b.kind, 'weaponBases');
assert.strictEqual(b.rows.length, 13);
assert.deepStrictEqual(b.rows.filter((r) => r.hovered).map((r) => r.name), ['Hook Axe']);
assert.ok(b.rows[0].lvl <= b.rows[12].lvl, 'sorted by level');
assert.strictEqual(buildBases('Item Class: Rings\n--------', data).kind, 'message');
assert.strictEqual(buildBases('no class here', data).kind, 'message');

// casters: the granted skill picks the right Shrine Sceptre
const SHRINE = `Item Class: Sceptres
Rarity: Normal
Shrine Sceptre
--------
Grants Skill: Level 20 Purity of Ice`;
const c = buildBases(SHRINE, data);
assert.strictEqual(c.kind, 'casterBases');
assert.deepStrictEqual(c.rows.filter((r) => r.hovered).map((r) => r.skill), ['Purity of Ice']);

// ----- hold keys -----
assert.deepStrictEqual(specToVks('Alt+R'), [0x12, 0x52]);
assert.deepStrictEqual(specToVks('Control+Shift+F3'), [0x11, 0x10, 0x72]);
assert.deepStrictEqual(specToVks('F7'), [0x76]);
assert.strictEqual(specToVks('Alt'), null);
assert.strictEqual(specToVks('R+Alt'), null);
assert.strictEqual(specToVks(''), null);

// ----- poe2db page parser (synthetic page in the same shape the AHK parser expected) -----
const html = `<img src="https://cdn.poe2db.tw/image/Art/2DItems/Weapons/OneHandWeapons/OneHandAxes/DullHatchet.webp">
<a>Dull Hatchet</a><div>Physical Damage: 4-10</div><div>Critical Hit Chance: 5.00%</div>
<div>Attacks per Second: 1.50</div><div>Requires: Level 1</div>
<img src="https://cdn.poe2db.tw/image/Art/2DItems/Weapons/OneHandWeapons/Uniques/Foo.webp"><div>Unique Thing</div>
<p>Modifier weight</p><img src="https://cdn.poe2db.tw/image/Art/2DItems/Weapons/OneHandWeapons/OneHandAxes/Late.webp">`;
assert.deepStrictEqual(parsePage(html, 'One_Hand_Axes'), [['One Hand Axes', 'Dull Hatchet', '1', '4', '10', '1.50', '5.00']]);
const caster = `<img src="x/2DItems/Weapons/OneHandWeapons/Wands/Withered.webp"><b>Withered Wand</b><div>Requires: Level 1</div><div>Grants Skill: Level 1 Chaos Bolt</div>`;
assert.deepStrictEqual(parsePage(caster, 'Wands', true), [['Wands', 'Withered Wand', '1', 'Chaos Bolt']]);

console.log('weapons ok');
