'use strict';
// Opens index.html in Node, without a browser or any package, so the tests can use the game the
// way a player does: press its buttons, read its notices, export and import files, close the tab.
//
// The script in index.html is a build whose names change every time, so nothing here depends on
// them. It relies only on element ids, data- attributes, visible text and the saved JSON.

const fs = require('node:fs');
const path = require('node:path');

const GAME = path.join(__dirname, '..', 'index.html');
const SAVE_KEY = 'small-worlds.save.v1';
const START = Date.UTC(2026, 0, 1, 12);

// ---------- A small document: only what the game uses ----------

const VOID = new Set(['area', 'br', 'hr', 'img', 'input', 'link', 'meta']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', '#39': "'" };
const decode = text => text.replace(/&(#?\w+);/g, (all, name) => ENTITIES[name] ?? all);
const camel = name => name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
const kebab = name => name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());

class Events {
  constructor() { this.listeners = []; }
  addEventListener(type, run, options) {
    this.listeners.push({ type, run, once: options?.once === true });
  }
  emit(event) {
    this['on' + event.type]?.(event);
    for (const entry of [...this.listeners]) {
      if (entry.type !== event.type) continue;
      if (entry.once) this.listeners.splice(this.listeners.indexOf(entry), 1);
      entry.run(event);
    }
  }
}

class Element extends Events {
  constructor(document, tag) {
    super();
    this.ownerDocument = document;
    this.tagName = tag.toUpperCase();
    this.attributes = new Map();
    this.childNodes = [];
    this.parentElement = null;
    this.style = {};
    this.returnValue = '';
    this.files = [];
    this.dataset = new Proxy({}, {
      get: (_, key) => this.attributes.get('data-' + kebab(String(key))),
      set: (_, key, value) => { this.setAttribute('data-' + kebab(String(key)), value); return true; },
    });
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: name => this.classList.toggle(name, true),
      remove: name => this.classList.toggle(name, false),
      toggle: (name, on = !this.classList.contains(name)) => {
        const names = this.className.split(/\s+/).filter(each => each && each !== name);
        this.className = (on ? [...names, name] : names).join(' ');
        return on;
      },
    };
  }

  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'id') this.ownerDocument.ids.set(this.id, this);
  }
  removeAttribute(name) { this.attributes.delete(name); }
  flag(name, on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); }

  get id() { return this.getAttribute('id') ?? ''; }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get hidden() { return this.attributes.has('hidden'); }
  set hidden(on) { this.flag('hidden', on); }
  get disabled() { return this.attributes.has('disabled'); }
  set disabled(on) { this.flag('disabled', on); }
  get open() { return this.attributes.has('open'); }
  get value() { return this.getAttribute('value') ?? ''; }
  set value(value) { this.setAttribute('value', value); }

  get children() { return this.childNodes.filter(node => node instanceof Element); }
  get isConnected() { return this === this.ownerDocument.body || (this.parentElement?.isConnected ?? false); }
  get textContent() {
    return this.childNodes.map(node => typeof node === 'string' ? node : node.textContent).join('');
  }
  set textContent(text) { this.empty(); this.childNodes = [String(text)]; }
  set innerHTML(html) { this.empty(); parse(this, html); }
  empty() { for (const child of this.children) child.parentElement = null; this.childNodes = []; }
  remove() {
    const siblings = this.parentElement?.childNodes;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }

  *walk() { for (const child of this.children) { yield child; yield* child.walk(); } }
  contains(node) { for (let at = node; at; at = at.parentElement) if (at === this) return true; return false; }
  matches(selector) { return matcher(selector)(this); }
  closest(selector) {
    for (let at = this; at; at = at.parentElement) if (at.matches(selector)) return at;
    return null;
  }
  querySelectorAll(selector) { return [...this.walk()].filter(matcher(selector)); }
  querySelector(selector) {
    const wanted = matcher(selector);
    for (const element of this.walk()) if (wanted(element)) return element;
    return null;
  }

  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; }
  getClientRects() { return [{}]; }
  compareDocumentPosition() { return 0; }

  dispatch(type, extra = {}) {
    const event = { type, target: this, preventDefault() {}, ...extra };
    for (let at = this; at; at = at.parentElement) at.emit(event);
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'A' && this.download) this.ownerDocument.page.saveFile(this);
    this.dispatch('click');
    const closes = this.tagName === 'BUTTON' && this.getAttribute('type') !== 'button';
    if (closes && this.closest('form')?.getAttribute('method') === 'dialog') {
      this.closest('dialog').close(this.value);
    }
  }
  showModal() { this.flag('open', true); }
  close(value) {
    if (!this.open) return;
    this.flag('open', false);
    if (value !== undefined) this.returnValue = value;
    queueMicrotask(() => this.emit({ type: 'close', target: this }));
  }
}

function parse(parent, html) {
  const document = parent.ownerDocument;
  const token = /<!--[^]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+|</g;
  let at = parent;
  for (const [text, closing, tag, attributes, selfClosing] of html.matchAll(token)) {
    if (closing) {
      let open = at;
      while (open !== parent && open.tagName !== closing.toUpperCase()) open = open.parentElement;
      if (open !== parent) at = open.parentElement;
    } else if (tag) {
      const element = new Element(document, tag);
      for (const [, name, a, b, c] of attributes.matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g)) {
        element.setAttribute(name, decode(a ?? b ?? c ?? ''));
      }
      element.parentElement = at;
      at.childNodes.push(element);
      if (!selfClosing && !VOID.has(tag)) at = element;
    } else if (!text.startsWith('<!--')) {
      at.childNodes.push(decode(text));
    }
  }
}

const matchers = new Map();
function matcher(selector) {
  if (!matchers.has(selector)) matchers.set(selector, compile(selector));
  return matchers.get(selector);
}
function compile(selector) {
  const any = selector.split(',').map(part => {
    const steps = part.trim().split(/\s+(?![^[]*\])/).map(simple);
    return element => {
      if (!steps.at(-1)(element)) return false;
      let step = steps.length - 2;
      for (let up = element.parentElement; up && step >= 0; up = up.parentElement) if (steps[step](up)) step--;
      return step < 0;
    };
  });
  return element => any.some(matches => matches(element));
}
function simple(text) {
  const tests = [];
  const rest = text.replace(/:not\(([^)]*)\)|:disabled|\[([\w-]+)(?:="([^"]*)")?\]|#([\w-]+)|\.([\w-]+)|^[a-z]+/g,
    (all, not, name, value, id, className) => {
      if (not) { const inner = simple(not); tests.push(element => !inner(element)); }
      else if (all === ':disabled') tests.push(element => element.disabled);
      else if (name) tests.push(element => value === undefined ? element.attributes.has(name) : element.getAttribute(name) === value);
      else if (id) tests.push(element => element.id === id);
      else if (className) tests.push(element => element.classList.contains(className));
      else tests.push(element => element.tagName === all.toUpperCase());
      return '';
    });
  if (rest) throw new Error(`The test page does not understand the selector ${text}`);
  return element => tests.every(test => test(element));
}

// ---------- The browser around it ----------

/** One browser's storage and clock. Tabs opened on the same device share both. */
class Device {
  constructor({ save = null, now = START } = {}) {
    this.now = now;
    this.stored = new Map();
    this.full = false;
    this.tabs = [];
    if (save !== null) this.stored.set(SAVE_KEY, typeof save === 'string' ? save : JSON.stringify(save));
  }
  get saveText() { return this.stored.get(SAVE_KEY) ?? null; }
  get save() { return JSON.parse(this.saveText); }
  /** Let time pass with every tab closed. */
  wait(seconds) { this.now += seconds * 1000; }
  open(game = GAME) { return Page.open(this, game); }
}

const scripts = new Map();
function scriptOf(file) {
  if (!scripts.has(file)) {
    const html = fs.readFileSync(file, 'utf8');
    scripts.set(file, html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>')));
  }
  return scripts.get(file);
}

const settled = async () => { for (let turn = 0; turn < 3; turn++) await new Promise(setImmediate); };

class Page {
  static async open(device, game) {
    const page = new Page(device);
    page.run(scriptOf(game));
    await settled();
    return page;
  }

  constructor(device) {
    this.device = device;
    this.downloads = [];
    this.reloading = false;
    this.ticks = [];
    device.tabs.push(this);

    const document = this.document = new Events();
    document.page = this;
    document.ids = new Map(); // the newest element with each id, so a lookup need not walk the page
    document.body = document.activeElement = new Element(document, 'body');
    document.visibilityState = 'visible';
    document.hasFocus = () => true;
    document.createElement = tag => new Element(document, tag);
    document.getElementById = id => {
      const element = document.ids.get(id);
      return element?.isConnected ? element : null;
    };
    document.querySelector = selector => document.body.querySelector(selector);
    document.querySelectorAll = selector => document.body.querySelectorAll(selector);
    document.body.innerHTML = '<div id="app"></div>';

    const window = this.window = new Events();
    Object.assign(window, {
      innerHeight: 800,
      scrollTo() {},
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      setTimeout: () => 0,
      clearTimeout() {},
      setInterval: run => this.ticks.push(run),
      location: { reload: () => { this.reloading = true; } },
      history: {
        pushState() {},
        back: () => queueMicrotask(() => window.emit({ type: 'popstate' })),
      },
      localStorage: {
        getItem: key => device.stored.get(key) ?? null,
        setItem: (key, value) => {
          if (device.full) throw new Error('QuotaExceededError');
          device.stored.set(key, String(value));
          for (const tab of device.tabs) {
            if (tab !== this) tab.window.emit({ type: 'storage', key, newValue: String(value) });
          }
        },
      },
    });
  }

  run(script) {
    const { device, window, document } = this;
    const Clock = class extends Date { static now() { return device.now; } };
    const files = { createObjectURL: blob => blob, revokeObjectURL() {} };
    const names = { window, document, navigator: {}, Date: Clock, URL: files, setTimeout: window.setTimeout, clearTimeout: window.clearTimeout, setInterval: window.setInterval, requestAnimationFrame: () => 0, Node: { DOCUMENT_POSITION_FOLLOWING: 4 } };
    new Function(...Object.keys(names), script)(...Object.values(names));
  }

  saveFile(link) { this.downloads.push({ name: link.download, blob: link.href }); }

  element(id) {
    const element = this.document.getElementById(id);
    if (!element) throw new Error(`There is no #${id} on the page.`);
    return element;
  }
  text(id) { return this.element(id).textContent.trim(); }

  /** Press a button. Fails if it is missing or disabled, as a player could not press it either. */
  async press(selector) {
    const button = this.document.querySelector(selector);
    if (!button) throw new Error(`There is no ${selector} to press.`);
    if (button.disabled) throw new Error(`${selector} is disabled.`);
    button.click();
    await settled();
  }

  /** Time passes with the tab open; the game ticks every `step` seconds. */
  play(seconds, step = 0.5) {
    for (let left = seconds; left > 0; left -= step) {
      this.device.now += Math.min(step, left) * 1000;
      for (const tick of this.ticks) tick();
    }
  }

  async close() {
    this.window.emit({ type: 'pagehide' });
    await settled();
    this.device.tabs = this.device.tabs.filter(tab => tab !== this);
  }

  /** The time-away notice, or null when none is showing. */
  get notice() { return this.element('offline').hidden ? null : this.text('offline-summary'); }
  /** The red warning, or null when none is showing. */
  get warning() { return this.element('warning').hidden ? null : this.text('warning'); }

  async export() {
    await this.press('#export-button');
    const file = this.downloads.at(-1);
    return { name: file.name, text: await file.blob.text() };
  }

  /** Choose a file in Save & settings. Resolves once the game asks to confirm or refuses it. */
  async choose(text, size = Buffer.byteLength(text)) {
    const input = this.element('import-file');
    input.files = [{ size, text: async () => text }];
    input.dispatch('change');
    await settled();
  }
  get asking() { return this.element('confirm-dialog').open; }
  async answer(yes) {
    await this.press(`#confirm-dialog button[value="${yes ? 'confirm' : 'cancel'}"]`);
  }
  async import(text) {
    await this.choose(text);
    if (!this.asking) throw new Error('The game did not offer to restore this file: ' + this.text('toast'));
    await this.answer(true);
  }
}

module.exports = { Device, START };
