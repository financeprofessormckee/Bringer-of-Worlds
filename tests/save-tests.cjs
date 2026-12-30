'use strict';
// Saves, imports and time away, in all four stages. Run with: node tests/save-tests.cjs
//
// Each stage has a fixture from a campaign played through the game's own buttons,
// once in version 14 and once in version 15. The extra-command fixture is separate.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Device, START } = require('./page.cjs');

const STAGES = ['settlement', 'planetary', 'system', 'interstellar'];
const MINUTE = 60;
const HOUR = 60 * MINUTE;

const read = (version, stage) => fs.readFileSync(path.join(__dirname, 'saves', version, stage + '.json'), 'utf8');
const saves = Object.fromEntries(STAGES.map(stage => [stage, read('v15', stage)]));

/** A device holding this save, at the moment it was made. */
const holding = text => new Device({ save: text, now: JSON.parse(text).lastSaved });
/** A device with a new game on it, at the moment this save was made. */
const newDeviceAt = text => new Device({ now: JSON.parse(text).lastSaved });

/** Import a file, following the reload the game asks for when the file is from another stage. */
async function importInto(page, text) {
  await page.import(text);
  return page.reloading ? page.device.open() : page;
}

function sameStock(actual, expected, within = 1e-6) {
  for (const [name, amount] of Object.entries(expected)) {
    const slack = Math.max(1, Math.abs(amount)) * within;
    assert.ok(Math.abs(actual[name] - amount) <= slack, `${name}: ${actual[name]} is not ${amount}`);
  }
}

// ---------- Export and import ----------

for (const stage of STAGES) {
  test(`${stage}: an exported save restores the same civilization on a new device`, async () => {
    const old = await holding(saves[stage]).open();
    const file = await old.export();
    assert.equal(file.name, `bringer-of-worlds-civilization-${JSON.parse(saves[stage]).civilization}.json`);
    assert.deepEqual(JSON.parse(file.text), JSON.parse(saves[stage]));

    const device = newDeviceAt(file.text);
    await importInto(await device.open(), file.text);
    assert.deepEqual(device.save, JSON.parse(saves[stage]));
  });

  test(`${stage}: a version 14 save opens as the same civilization`, async () => {
    const device = holding(read('v14', stage));
    const page = await device.open();
    assert.equal(page.warning, null);
    assert.deepEqual(device.save, JSON.parse(saves[stage]));
  });
}

test('an import replaces the game only after the player confirms', async () => {
  const device = newDeviceAt(saves.settlement);
  const page = await device.open();
  const before = device.saveText;
  await page.choose(saves.settlement);
  assert.equal(page.asking, true);
  await page.answer(false);
  assert.equal(device.saveText, before);
});

// This v15 settlement earned 104 points from 20 farm-only runs, bought an extra
// command and built 30 farms. It has the starter farm and one command left.
const extra = read('v15', 'extra-command');

test('the starter farm and 30 more can be imported with one command left', async () => {
  const device = newDeviceAt(extra);
  await importInto(await device.open(), extra);
  assert.equal(device.save.extraCommands, 1);
  assert.equal(device.save.buildings.farm, 31);
  assert.equal(device.save.commands, 1);
});

async function lastFarm() {
  const device = holding(extra);
  device.wait(5 * HOUR); // enough minerals for the last farm
  const page = await device.open();
  await page.press('[data-build="farm"]');
  const file = await page.export();
  const saved = JSON.parse(file.text);
  assert.equal(saved.actions.farm, 31);
  assert.equal(saved.buildings.farm, 32);
  assert.equal(saved.commands, 0);

  return file.text;
}

test('the settlement can reload the last farm on startup', { todo: '#11' }, async () => {
  const text = await lastFarm();
  const device = holding(text);
  const page = await device.open();
  assert.equal(page.warning, null);
  assert.deepEqual(JSON.parse((await page.export()).text), JSON.parse(text));
});

test('a farm bought with the extra command survives export and import', { todo: '#11' }, async () => {
  const text = await lastFarm();
  const other = newDeviceAt(text);
  await importInto(await other.open(), text);
  assert.deepEqual(other.save, JSON.parse(text));
});

test('a confirmed import from another stage saves before reloading', async () => {
  const device = holding(saves.settlement);
  const page = await device.open();
  await page.choose(saves.planetary);
  assert.equal(page.asking, true);
  await page.answer(true);
  assert.equal(page.reloading, true);
  assert.equal(device.save.stage, 'planetary');
  assert.equal((await device.open()).warning, null);
});

test('an import from another stage stays on the page if storage fills up', { todo: '#12' }, async () => {
  const device = holding(saves.settlement);
  const page = await device.open();
  const before = device.saveText;
  await page.choose(saves.planetary);
  assert.equal(page.asking, true);
  device.full = true;
  await page.answer(true);

  assert.equal(device.saveText, before);
  assert.equal(page.reloading, false);
  assert.match(page.warning || page.text('toast'), /could not save/i);
});

// ---------- Time away ----------

test('a new settlement earns 1 food, 1 mineral and 1.5 energy a second while the tab is closed', async () => {
  const device = new Device();
  await (await device.open()).close();
  device.wait(10 * MINUTE);
  const page = await device.open();
  // It starts with 100 food, 120 minerals and 30 energy.
  sameStock(device.save.resources, { food: 700, minerals: 720, energy: 930, alloys: 0, goods: 0, science: 0 });
  assert.match(page.notice, /^Your settlement ran for 10m 0s\. \+600 food · \+600 minerals · \+900 energy\./);
});

test('a smelter that runs out of minerals while the tab is closed slows to what the mine supplies', async () => {
  const device = new Device();
  const page = await device.open();
  await page.press('[data-build="smelter"]');
  await page.close();
  device.wait(10 * MINUTE);
  await device.open();
  // It costs 45 food and 95 minerals, which leaves 25 minerals. It uses 1.2 a second and the mine
  // digs 1, so they last 125 s at 0.4 alloys a second. For the other 475 s it runs at 1 / 1.2 speed.
  sameStock(device.save.resources, {
    food: 100 - 45 + 600,
    minerals: 0,
    energy: 30 + 125 * (1.5 - 0.8) + 475 * (1.5 - 0.8 / 1.2),
    alloys: 125 * 0.4 + 475 * (0.4 / 1.2),
  });
});

for (const stage of STAGES) {
  test(`${stage}: an hour closed is worth the same as an hour open`, async () => {
    const closed = holding(saves[stage]);
    closed.wait(HOUR);
    await closed.open();

    const open = holding(saves[stage]);
    const page = await open.open();
    page.play(HOUR, 5 * MINUTE);
    await page.close();

    assert.equal(closed.save.lastSaved, open.save.lastSaved);
    assert.ok(Math.abs(closed.save.elapsed - open.save.elapsed) < 1e-3);
    sameStock(closed.save.resources, open.save.resources);
    assert.deepEqual(closed.save.dispatch.pending, open.save.dispatch.pending);
  });

  test(`${stage}: importing an hour-old save gives the same credit as opening it`, async () => {
    const opened = holding(saves[stage]);
    opened.wait(HOUR);
    await opened.open();

    const imported = newDeviceAt(saves[stage]);
    imported.wait(HOUR);
    await importInto(await imported.open(), saves[stage]);
    assert.deepEqual(imported.save, opened.save);
  });
}

for (const stage of STAGES) {
  test(`${stage}: importing over a game in the same stage shows the time-away notice for the new save`, async () => {
    const opened = holding(saves[stage]);
    opened.wait(HOUR);
    const expected = (await opened.open()).notice;
    assert.match(expected, /ran for 1h\./);

    const device = holding(saves[stage]);
    const page = await device.open();
    device.wait(HOUR);
    await page.import(saves[stage]);
    assert.equal(page.reloading, false);
    assert.equal(page.notice, expected);
  });
}

test('system: a night closed is worth about the same as a night open', async () => {
  // Past the first hour the game uses the average of a year, so this one is close and not exact.
  const closed = holding(saves.system);
  closed.wait(8 * HOUR);
  await closed.open();
  const open = holding(saves.system);
  const page = await open.open();
  page.play(8 * HOUR, HOUR / 2);
  await page.close();
  sameStock(closed.save.resources, open.save.resources, 0.05);
});

for (const stage of STAGES) {
  test(`${stage}: a year away leaves at most three dispatches and a save that still opens`, async () => {
    const device = holding(saves[stage]);
    device.wait(365 * 24 * HOUR);
    await (await device.open()).close();
    assert.equal(device.save.dispatch.pending.length, 3);
    assert.equal((await device.open()).warning, null);
  });
}

test('the notice appears after 30 seconds away, not before', async () => {
  for (const [seconds, shown] of [[29, false], [30, true]]) {
    const device = holding(saves.settlement);
    device.wait(seconds);
    assert.equal((await device.open()).notice !== null, shown, `${seconds} seconds`);
  }
});

test('reopening straight away does not credit the same time twice', async () => {
  const device = holding(saves.settlement);
  device.wait(HOUR);
  await (await device.open()).close();
  const once = device.save.resources;
  await device.open();
  assert.deepEqual(device.save.resources, once);
});

test('setting the clock back loses nothing, and setting it right again earns nothing extra', async () => {
  const device = holding(saves.settlement);
  device.wait(-2 * HOUR);
  await (await device.open()).close();
  assert.deepEqual(device.save.resources, JSON.parse(saves.settlement).resources);
  device.wait(2 * HOUR);
  await (await device.open()).close();
  assert.deepEqual(device.save.resources, JSON.parse(saves.settlement).resources);
});

// ---------- Files the game should refuse ----------

const edited = (stage, change) => {
  const save = JSON.parse(saves[stage]);
  change(save);
  return JSON.stringify(save);
};
const refused = {
  'a file that is not JSON': ['hello', /not valid JSON/],
  'half a file': [saves.planetary.slice(0, 3000), /not valid JSON/],
  'JSON that is not a save': ['[]', /Unsupported save version/],
  'a save from a later version': [edited('settlement', save => { save.version = 99; }), /Unsupported save version/],
  'an unknown stage': [edited('system', save => { save.stage = 'galactic'; }), /unknown stage/],
  'stock below zero': [edited('settlement', save => { save.resources.food = -1; }), /resource totals/],
  'a missing resource': [edited('interstellar', save => { delete save.resources.science; }), /resource totals/],
  'a free building': [edited('settlement', save => { save.buildings.farm++; }), /Building counts do not match/],
  'a command given back': [edited('settlement', save => { save.commands++; }), /command budget/],
  'a planet with a district nobody paid for': [edited('planetary', save => { save.districts[1].solar++; }), /command budget/],
  'a planet reached without a Charter': [edited('planetary', save => { save.settlementComplete = false; }), /./],
};
for (const [name, [text, reason]] of Object.entries(refused)) {
  test(`import refuses ${name} and keeps the current game`, async () => {
    const device = holding(saves.settlement);
    const page = await device.open();
    await page.press('#settings-button');
    await page.choose(text);
    assert.equal(page.asking, false);
    assert.match(page.text('settings-message'), /^Import rejected: .*Your current civilization is unchanged\.$/);
    assert.match(page.text('settings-message'), reason);
    await page.close();
    assert.deepEqual(device.save, JSON.parse(saves.settlement));
  });
}

test('import refuses a file over 100 kB without reading it', async () => {
  const page = await holding(saves.settlement).open();
  await page.choose(saves.settlement, 100001);
  assert.equal(page.asking, false);
  assert.match(page.text('toast'), /too large/);
});

test('a damaged save in the browser is kept, offered for download, and never written over', async () => {
  const damaged = saves.settlement.slice(0, 2000);
  const device = new Device({ save: damaged });
  const page = await device.open();
  assert.match(page.warning, /could not be loaded/);
  page.play(MINUTE, 5);
  await page.close();
  assert.equal(device.saveText, damaged);
  await page.press('#original-button');
  assert.equal(await page.downloads.at(-1).blob.text(), damaged);
});

// ---------- Two tabs, and a browser with no room ----------

for (const stage of STAGES) {
  test(`${stage}: an older tab pauses when a newer one saves, and does not write over it`, async () => {
    const device = holding(saves[stage]);
    const older = await device.open();
    device.wait(MINUTE);
    const newer = await device.open();
    assert.match(older.warning, /Another tab changed this world/);
    await newer.close();
    const kept = device.saveText;
    older.play(MINUTE, 5);
    await older.close();
    assert.equal(device.saveText, kept);
  });

  test(`${stage}: when the browser has no room, the game says so and can still export`, async () => {
    const device = holding(saves[stage]);
    const page = await device.open();
    device.full = true;
    for (let turn = 0; turn < 3; turn++) {
      page.play(10, 5);
      await page.press('#settings-button');
    }
    assert.match(page.warning, /Could not save in this browser\. Export a backup/);
    const file = JSON.parse((await page.export()).text);
    assert.equal(file.lastSaved, device.now);
    assert.ok(file.elapsed > JSON.parse(saves[stage]).elapsed);

    // Once there is room again, it goes back to saving.
    device.full = false;
    page.play(30, 5);
    await page.close();
    assert.equal(device.save.lastSaved, device.now);
  });
}
