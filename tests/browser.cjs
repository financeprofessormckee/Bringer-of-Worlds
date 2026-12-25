'use strict';
// Opens index.html in the Chrome, Edge or Chromium already on this computer, for the checks that need a
// real browser: the names a screen reader is given, contrast, keyboard focus and animation.
//
// There is nothing to install. Node starts the browser without a window and talks to it over a pipe.
// If it isn't found, set CHROME_PATH to the program.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');

const GAME = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const SAVE_KEY = 'small-worlds.save.v1';
const START = Date.UTC(2026, 0, 1, 12);

function findBrowser() {
  const { CHROME_PATH, LOCALAPPDATA, ProgramFiles, 'ProgramFiles(x86)': ProgramFiles86 } = process.env;
  const places = {
    win32: [ProgramFiles, ProgramFiles86, LOCALAPPDATA].filter(Boolean).flatMap(folder => [
      path.join(folder, 'Google/Chrome/Application/chrome.exe'),
      path.join(folder, 'Microsoft/Edge/Application/msedge.exe'),
    ]),
    darwin: ['Google Chrome', 'Microsoft Edge', 'Chromium'].map(name => `/Applications/${name}.app/Contents/MacOS/${name}`),
    linux: ['google-chrome', 'microsoft-edge', 'chromium', 'chromium-browser'].map(name => `/usr/bin/${name}`),
  };
  return [CHROME_PATH, ...(places[process.platform] ?? [])].find(file => file && fs.existsSync(file)) ?? null;
}

/** Runs in the page before the game does. */
function prepare(saveKey, save, now) {
  localStorage.setItem('small-worlds.audio', '{"muted":true}');
  if (save && !localStorage.getItem(saveKey)) localStorage.setItem(saveKey, save);
  // The game's clock moves only with its own ticks, so every run gets the same sites, maps and dispatches.
  // Setting `held` stops the ticks, so a test can look at the page without it being redrawn.
  Date.now = () => now;
  const repeat = window.setInterval;
  window.setInterval = (tick, ms) => repeat(() => { if (!window.held) { now += ms; tick(); } }, ms);
}

class Browser {
  constructor(file) {
    this.profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bringer-tests-'));
    const flags = ['--headless', '--remote-debugging-pipe', '--no-first-run', `--user-data-dir=${this.profile}`];
    this.process = spawn(file, [...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    this.replies = new Map();
    this.sent = 0;
    this.closed = new Promise(resolve => this.process.once('exit', resolve).once('error', resolve));
    this.closed.then(() => { for (const { reject } of this.replies.values()) reject(new Error(`${file} closed.`)); });
    this.process.stdio[3].on('error', () => {}); // it closed; the line above says so
    let text = '';
    this.process.stdio[4].setEncoding('utf8').on('data', chunk => {
      const messages = (text + chunk).split('\0');
      text = messages.pop();
      for (const message of messages) this.receive(JSON.parse(message));
    });
  }

  receive({ id, result, error }) {
    const reply = this.replies.get(id);
    this.replies.delete(id);
    if (error) reply?.reject(new Error(error.message));
    else reply?.resolve(result);
  }

  send(method, params = {}, sessionId) {
    const id = ++this.sent;
    return new Promise((resolve, reject) => {
      this.replies.set(id, { resolve, reject });
      this.process.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }

  /** Open the game in its own empty storage, or with a save in it that was made `away` seconds ago. */
  async open(save = null, away = 0) {
    const { browserContextId } = await this.send('Target.createBrowserContext');
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId, width: 1200, height: 900 });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page((method, params) => this.send(method, params, sessionId));
    const settings = [SAVE_KEY, save && JSON.stringify({ ...save, lastSaved: START }), START + away * 1000];
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.send('Page.enable');
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${prepare})(...${JSON.stringify(settings)})` });
    await page.send('Page.navigate', { url: GAME });
    await page.until(() => document.querySelector('main'));
    return page;
  }

  async close() {
    this.send('Browser.close').catch(() => {});
    await this.closed;
    fs.rmSync(this.profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

class Page {
  constructor(send) { this.send = send; }

  /** Run a function in the page and return what it returns. */
  async run(fn, ...args) {
    const { result, exceptionDetails: failed } = await this.send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (failed) throw new Error(failed.exception?.description ?? failed.text);
    return result.value;
  }

  /** Wait for a function in the page to return something, through a reload if there is one. */
  async until(fn, ...args) {
    for (const end = Date.now() + 10000; Date.now() < end; await sleep(50)) {
      const value = await this.run(fn, ...args).catch(() => null);
      if (value) return value;
    }
    throw new Error(`Waited 10 seconds for ${fn}`);
  }

  hold(on) { return this.run(on => { window.held = on; }, on); }
  text(selector) { return this.run(selector => document.querySelector(selector).textContent.trim(), selector); }

  /** The save as the game would write it now. */
  save() {
    return this.run(key => {
      window.dispatchEvent(new Event('pagehide'));
      return JSON.parse(localStorage.getItem(key));
    }, SAVE_KEY);
  }

  async key(name) {
    const [key, code, text] = { Enter: ['Enter', 13, '\r'], Space: [' ', 32, ' '], Escape: ['Escape', 27] }[name];
    const event = { key, code: name, windowsVirtualKeyCode: code };
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  }

  /** Put keyboard focus on a control and press a key. Fails if the control is missing, hidden or disabled. */
  async press(selector, key = 'Enter') {
    const ready = await this.run(selector => {
      const control = document.querySelector(selector);
      control?.focus();
      return control !== null && document.activeElement === control;
    }, selector);
    if (!ready) throw new Error(`${selector} cannot take keyboard focus.`);
    await this.key(key);
  }

  /** The names the browser gives a screen reader for the elements a selector finds. */
  async names(selector) {
    const expression = `[...document.querySelectorAll(${JSON.stringify(selector)})]`;
    const { result: list } = await this.send('Runtime.evaluate', { expression });
    const { result: items } = await this.send('Runtime.getProperties', { objectId: list.objectId, ownProperties: true });
    const names = [];
    for (const { value } of items.filter(({ name }) => /^\d+$/.test(name))) {
      const { nodes } = await this.send('Accessibility.getPartialAXTree', { objectId: value.objectId, fetchRelatives: false });
      names.push(nodes[0].name?.value ?? '');
    }
    return names;
  }

  /** Draw the elements a selector finds as if they were hovered or focused. */
  async force(selector, states) {
    await this.send('DOM.enable');
    await this.send('CSS.enable');
    const { root } = await this.send('DOM.getDocument');
    const { nodeIds } = await this.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    for (const nodeId of nodeIds) await this.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states });
  }
}

module.exports = { Browser, findBrowser };
