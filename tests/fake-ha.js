// A browser (jsdom) with the built bundle and a small Home Assistant behind it.
const fs = require('node:fs');
const path = require('node:path');
const { mock } = require('node:test');
const { JSDOM } = require('jsdom');

const BUNDLE = path.join(__dirname, '..', 'dist', 'homie-scheduler-cards.js');
const BRIDGE = 'sensor.homie_scheduler_info';
const SCHEDULER_SWITCH = 'switch.homie_scheduler_enabled';
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

// Keys the integration's update_item schema knows; any other key makes HA refuse the call
const UPDATE_ITEM_KEYS = new Set([
  'entry_id', 'id', 'entity_id', 'enabled', 'time', 'duration', 'weekdays', 'service_start', 'service_end', 'title',
]);

class FakeHA {
  constructor({ now = '2026-12-28T10:00:00', items = [], entities = {}, bridge = {}, before = '' } = {}) {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date(now) });
    const dom = new JSDOM('<!doctype html><body></body>', {
      url: 'http://localhost:8123/',
      runScripts: 'outside-only',
    });
    this.window = dom.window;
    this.document = dom.window.document;
    for (const name of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']) {
      this.window[name] = globalThis[name];
    }
    this.window.requestAnimationFrame = (cb) => globalThis.setTimeout(cb, 16);
    this.warnings = [];
    this.window.console = { info() {}, log() {}, error() {}, warn: (...a) => this.warnings.push(a) };
    this.window.eval(before); // what an earlier script on the page left behind
    this.window.eval(fs.readFileSync(BUNDLE, 'utf8').replace(/\nexport \{\};\s*$/, '\n'));

    this.cards = [];
    this.calls = [];
    this.subscribers = new Set();
    this.failing = new Set();
    this.states = {};
    this._set(BRIDGE, 'active', {
      integration: 'homie_scheduler',
      entry_id: 'entry',
      entity_ids: Object.keys(entities),
      active_buttons: {},
      ...bridge,
      items,
    });
    this._set(SCHEDULER_SWITCH, 'on', {});
    for (const [id, { state, ...attributes }] of Object.entries(entities)) this._set(id, state ?? 'off', attributes);
  }

  _set(entityId, state, attributes) {
    const old = this.states[entityId];
    const stamp = new Date().toISOString();
    const next = {
      entity_id: entityId,
      state,
      attributes: structuredClone(attributes ?? old?.attributes ?? {}),
      last_changed: old?.state === state ? old.last_changed : stamp,
      last_updated: stamp,
    };
    this.states = { ...this.states, [entityId]: next };
    return { entity_id: entityId, old_state: old ?? null, new_state: next };
  }

  /** Change a state the way HA does: an event for subscribers, a new hass object for cards on screen. */
  set(entityId, state, attributes) {
    const data = this._set(entityId, state, attributes);
    for (const cb of [...this.subscribers]) cb({ data });
    this.push();
  }

  setBridge(changes) {
    const bridge = this.states[BRIDGE];
    this.set(BRIDGE, bridge.state, { ...bridge.attributes, ...changes });
  }

  push() {
    for (const card of this.cards) if (card.isConnected) card.hass = this.hass();
  }

  hass() {
    return {
      states: this.states,
      callService: (domain, service, data) => this._call(domain, service, data),
      connection: {
        subscribeEvents: async (cb) => {
          this.subscribers.add(cb);
          return () => this.subscribers.delete(cb);
        },
      },
    };
  }

  get items() {
    return this.states[BRIDGE].attributes.items;
  }

  called(name) {
    return this.calls.filter((c) => c.name === name).map((c) => c.data);
  }

  async _call(domain, service, data) {
    const name = `${domain}.${service}`;
    this.calls.push({ name, data });
    if (this.failing.has(name)) throw new Error(`${name} refused`);
    const bridge = this.states[BRIDGE].attributes;
    if (domain === 'homie_scheduler') {
      if (service === 'set_active_button') {
        const { button_id, timer_end, duration } = data;
        this.setBridge({ active_buttons: { [data.entity_id]: { button_id, timer_end, duration } } });
      } else if (service === 'add_item') {
        const { entry_id, ...item } = data;
        this.setBridge({ items: [...bridge.items, { id: `item-${bridge.items.length + 1}`, ...item }] });
      } else if (service === 'update_item') {
        const extra = Object.keys(data).filter((key) => !UPDATE_ITEM_KEYS.has(key));
        if (extra.length) throw new Error(`extra keys not allowed: ${extra}`);
        const { entry_id, id, ...changes } = data;
        this.setBridge({
          items: bridge.items.map((item) => {
            if (item.id !== id) return item;
            return Object.fromEntries(Object.entries({ ...item, ...changes }).filter(([, v]) => v !== null));
          }),
        });
      } else if (service === 'delete_item') {
        this.setBridge({ items: bridge.items.filter((item) => item.id !== data.id) });
      }
    } else if (service === 'turn_on' || service === 'turn_off') {
      // As in HA, a service only acts on entities of its own domain
      if (data.entity_id.split('.')[0] === domain) this.set(data.entity_id, service === 'turn_on' ? 'on' : 'off');
    }
  }

  /** Put a card on the dashboard. */
  async show(type, config) {
    const card = this.document.createElement(type);
    card.setConfig(config);
    card.hass = this.hass();
    this.document.body.appendChild(card);
    this.cards.push(card);
    await this.wait(200);
    return card;
  }

  async hide(card) {
    card.remove();
    await this.wait(0);
  }

  async showAgain(card) {
    card.hass = this.hass();
    this.document.body.appendChild(card);
    await this.wait(200);
  }

  /** Let time pass, in steps so that promises between timers get their turn. */
  async wait(ms) {
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    await settle();
    const step = ms > 10_000 ? 1000 : 50;
    for (let left = ms; left > 0; left -= step) {
      mock.timers.tick(Math.min(step, left));
      await settle();
    }
    // jsdom resolves some work on real microtasks only
    await new Promise((resolve) => setImmediate(resolve));
  }

  click(card, selector) {
    card.shadowRoot.querySelector(selector).click();
  }

  change(element, value) {
    element.value = value;
    element.dispatchEvent(new this.window.Event('change', { bubbles: true }));
  }

  close() {
    this.window.close();
    mock.timers.reset();
  }
}

module.exports = { FakeHA, BRIDGE, SCHEDULER_SWITCH, EVERY_DAY };
