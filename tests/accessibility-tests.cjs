'use strict';
// Accessibility checks in a real browser, each named after the WCAG 2.2 success criterion it covers.
// Run with: node tests/accessibility-tests.cjs
//
// index.html is a build whose inner names change every time, so nothing here depends on them. The tests
// rely only on element ids, classes, data- attributes, visible text and the saved JSON.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { Browser, findBrowser } = require('./browser.cjs');

const STAGES = ['settlement', 'planetary', 'system', 'interstellar'];
const MINUTE = 60;
const program = findBrowser();
const skip = program ? false : 'No Chrome, Edge or Chromium found. Set CHROME_PATH to one.';

let browser, fresh, finished;
before(async () => {
  if (skip) return;
  browser = new Browser(program);
  fresh = await (await browser.open()).save();
  fresh.vignettes = ['enterSettlement']; // the opening story note has been read
  // A settlement with its commands spent and every later stage open, made from the game's own new save.
  finished = structuredClone(fresh);
  Object.assign(finished, {
    commands: 0, prestige: 1000, settlementComplete: true, charterCivilization: 1, planetaryComplete: true, systemComplete: true,
  });
  finished.actions.farm += 30;
  finished.buildings.farm += 30;
});
after(() => browser?.close());

/** Start a new run of a stage the way a player does, from a finished settlement. */
async function start(stage) {
  const page = await browser.open(finished);
  await page.press(stage === 'settlement' ? '#prestige-button' : `#${stage}-button`);
  await page.press('#confirm-action');
  const started = stage => document.querySelector('footer').textContent.includes(stage)
    && document.querySelector('#civilization').textContent === '02';
  await page.until(started, stage);
  return page;
}
const noteIsOpen = () => document.querySelector('#vignette-dialog').open;
/** Press Escape and wait until the game has taken the dialog out of the browser's history too. */
async function closeDialog(page) {
  await page.key('Escape');
  await page.until(() => !document.querySelector('dialog[open]') && history.state === null);
}

// ---------- Names ----------

for (const stage of STAGES) {
  test(`${stage}: every dialog is named by its heading (4.1.2)`, { skip }, async () => {
    const page = stage === 'settlement' ? await browser.open({ ...fresh, vignettes: [] }) : await start(stage);
    const checkOpenDialog = async () => {
      const heading = await page.text('dialog[open] h2');
      assert.ok(heading);
      assert.deepEqual(await page.names('dialog[open]'), [heading]);
    };
    await page.until(noteIsOpen);
    await checkOpenDialog();
    await closeDialog(page);
    await page.press('#help-button');
    await checkOpenDialog();
    await closeDialog(page);
    await page.press('#settings-button');
    await checkOpenDialog();
    await page.press('#new-game-button');
    await checkOpenDialog();
  });
}

/** A label replaces the words on a button, so it has to include them, or saying "click Add command" finds nothing. */
async function checkLabels(page) {
  await page.hold(true);
  const words = await page.run(() => {
    const read = node => node.nodeType === Node.TEXT_NODE ? node.data
      : node.matches('[aria-hidden="true"]') ? '' : [...node.childNodes].map(read).join('');
    return [...document.querySelectorAll('main button[aria-label]')].map(button => button.checkVisibility() && read(button));
  });
  const names = await page.names('main button[aria-label]');
  await page.hold(false);
  const plain = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  assert.ok(words.some(Boolean));
  words.forEach((text, i) => {
    if (text) assert.ok(plain(names[i]).includes(plain(text)), `a button reads "${text}" but is named "${names[i]}"`);
  });
}

for (const stage of STAGES) {
  test(`${stage}: a button's name includes the words on it (2.5.3)`, { skip }, async () => {
    const page = await start(stage);
    if (stage !== 'settlement') {
      await page.until(noteIsOpen);
      await closeDialog(page);
    }
    if (stage === 'interstellar') await page.press('#interstellar-unlock-laneCharts'); // offers "Chart free"
    await checkLabels(page);
  });
}

test('settlement: an ON/OFF switch says which building it is for and agrees with its state (2.5.3, 4.1.2)', { skip }, async () => {
  const page = await browser.open(finished);
  const state = () => page.run(() => document.querySelector('#toggle-farm').getAttribute('aria-pressed'));
  assert.deepEqual([await page.names('#toggle-farm'), await state()], [['Farm: ON'], 'true']);
  await page.press('#toggle-farm');
  assert.deepEqual([await page.names('#toggle-farm'), await state()], [['Farm: OFF'], 'false']);
  await checkLabels(page);
});

// ---------- Contrast ----------

/** Contrast ratios of the map's text and of paused buildings, worked out from the colours the browser would paint. */
function contrasts(selector) {
  const channels = colour => colour.match(/[\d.]+/g).slice(0, 3).map(Number);
  const mix = (front, back, share) => front.map((value, i) => value * share + back[i] * (1 - share));
  const light = colour => {
    const [r, g, b] = colour.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  const page = channels(getComputedStyle(document.body).backgroundColor);
  return [...document.querySelectorAll(selector)].map(text => {
    const style = getComputedStyle(text);
    const shape = text.closest('g[data-region]')?.querySelector('polygon');
    if (!shape) return { text: text.textContent, ratio: ratio(mix(channels(style.color), page, Number(style.opacity)), page) };
    const { fill, filter, opacity } = getComputedStyle(shape);
    const brightness = Number(filter.match(/brightness\(([\d.]+)\)/)?.[1] ?? 1);
    const region = mix(channels(fill).map(value => Math.min(255, value * brightness)), page, Number(opacity));
    // An outline drawn behind the letters is what the eye compares them with.
    const outlined = style.paintOrder.startsWith('stroke') && style.stroke !== 'none' && parseFloat(style.strokeWidth) >= 2;
    return { text: text.textContent, ratio: ratio(channels(style.fill), outlined ? channels(style.stroke) : region) };
  });
}
function readable(measured) {
  assert.ok(measured.length);
  for (const { text, ratio } of measured) assert.ok(ratio >= 4.5, `"${text}" is at ${ratio.toFixed(2)}:1 and needs 4.5:1`);
}

test('planetary: text on the map is readable on every kind of region, also hovered and focused (1.4.3)', { skip }, async () => {
  // Two universities in each outer region settle them all and leave them short of power, so every kind of text shows.
  const save = await (await start('planetary')).save();
  save.vignettes.push('enterPlanetary');
  for (const districts of save.districts.slice(1)) { districts.university += 2; save.commands -= 2; }
  const page = await browser.open(save);
  // Without this, the colours fade from one state to the next.
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.press('#grid-toggle');
  await page.hold(true);
  const kinds = await page.run(() => [...document.querySelectorAll('.region.settled .hex-biome')].map(label => label.textContent));
  assert.equal(new Set(kinds).size, 6);
  for (const [text, count] of [['.hex-biome', 7], ['.hex-flow', 7], ['.hex-power', 6]]) {
    for (const states of [[], ['hover'], ['focus', 'focus-visible']]) {
      await page.force('.region', states);
      const measured = await page.run(contrasts, text);
      assert.equal(measured.length, count);
      readable(measured);
    }
  }
});

test('settlement: the name of a paused building is still readable (1.4.3)', { skip }, async () => {
  const page = await browser.open(finished);
  await page.press('#toggle-farm');
  readable(await page.run(contrasts, '.paused h3'));
});

// ---------- Motion ----------

const endless = () => document.getAnimations().filter(each => each.effect.getComputedTiming().iterations === Infinity).length;

test('settlement: one switch stops the moving scenery, and the game remembers it outside the save (2.2.2)', { skip }, async () => {
  const page = await browser.open(finished);
  assert.ok(await page.run(endless) > 0);
  const fields = Object.keys(await page.save());

  await page.press('#settings-button');
  assert.deepEqual(await page.names('#still-scenery'), ['Keep the scenery still']);
  await page.press('#still-scenery', 'Space');
  assert.equal(await page.run(endless), 0);
  assert.deepEqual(Object.keys(await page.save()), fields);

  await page.run(() => { window.old = true; location.reload(); });
  await page.until(() => !window.old && document.querySelector('main'));
  assert.equal(await page.run(endless), 0);
  await page.press('#settings-button');
  await page.press('#still-scenery', 'Space');
  assert.ok(await page.run(endless) > 0);
});

test('settlement: a dispatch that costs too much does not blink while the player waits (2.2.2)', { skip }, async () => {
  const save = await (await browser.open(fresh, 30 * MINUTE)).save();
  for (const name in save.resources) save.resources[name] = 0;
  const page = await browser.open(save);
  const needs = () => [...document.querySelectorAll('.dispatch-need')].map(need => need.textContent);
  const first = await page.run(needs);
  assert.match(first.join(), /Need \d+ more/);
  await page.run(() => {
    window.fades = 0;
    window.card = document.querySelector('.dispatch-card');
    document.addEventListener('animationstart', event => { if (event.target.matches('.dispatch-card')) window.fades++; });
  });
  await sleep(2500);
  assert.notDeepEqual(await page.run(needs), first); // the amounts count down,
  assert.ok(await page.run(() => window.card.isConnected)); // in the same cards,
  await page.press('[data-dispatch="0"][data-choice="x"]');
  await sleep(200);
  assert.equal(await page.run(() => window.fades), 0); // and only a new dispatch fades in
});

// ---------- Keyboard focus ----------

test('settlement: focus moves to the next dispatch, then on to the page below (2.4.3)', { skip }, async () => {
  const save = { ...fresh, resources: Object.fromEntries(Object.keys(fresh.resources).map(name => [name, 1e6])) };
  const page = await browser.open(save, 30 * MINUTE);
  const waiting = () => document.querySelectorAll('.dispatch-card').length;
  const focused = () => ({ dispatch: document.activeElement.dataset.dispatch, id: document.activeElement.id });
  assert.equal(await page.run(waiting), 3);
  await page.press('[data-dispatch="0"][data-choice="0"]');
  assert.deepEqual([await page.run(waiting), (await page.run(focused)).dispatch], [2, '0']);
  await page.press('[data-dispatch="1"][data-choice="x"]');
  assert.deepEqual([await page.run(waiting), (await page.run(focused)).dispatch], [1, '0']);
  await page.press('[data-dispatch="0"][data-choice="x"]');
  assert.deepEqual([await page.run(waiting), (await page.run(focused)).id], [0, 'tab-build']);
});

test('settlement: focus stays on the landing site that was chosen (2.4.3)', { skip }, async () => {
  const page = await browser.open(fresh);
  const site = await page.run(() => document.querySelector('.site-card[aria-pressed="false"]').dataset.site);
  await page.press(`[data-site="${site}"]`);
  const focused = () => ({ site: document.activeElement.dataset.site, chosen: document.activeElement.getAttribute('aria-pressed') });
  assert.deepEqual(await page.run(focused), { site, chosen: 'true' });
});
