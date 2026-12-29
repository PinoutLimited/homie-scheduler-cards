const { afterEach, beforeEach, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { FakeHA, EVERY_DAY } = require('./fake-ha.js');

const CARDS = {
  'homie-scheduler-boiler-button': 'switch.boiler',
  'homie-scheduler-boiler-status': 'switch.boiler',
  'homie-scheduler-boiler-slots': 'switch.boiler',
  'homie-scheduler-climate-slots': 'climate.ac',
};

let ha;
beforeEach(() => {
  ha = new FakeHA({
    entities: { 'switch.boiler': {}, 'climate.ac': { state: 'off', hvac_modes: ['off', 'cool'], fan_modes: ['auto'] } },
  });
});
afterEach(() => ha.close());

test('the card picker gets types without the custom: prefix, which HA adds itself', () => {
  const types = Array.from(ha.window.customCards, (c) => c.type).sort();
  assert.deepEqual(types, Object.keys(CARDS).sort());
});

for (const [type, entity] of Object.entries(CARDS)) {
  describe(type, () => {
    test('leaves nothing listening after the dashboard is closed', async () => {
      const card = ha.document.createElement(type);
      card.setConfig({ entity });
      ha.cards.push(card);
      for (let i = 0; i < 3; i++) card.hass = ha.hass();
      ha.document.body.appendChild(card);
      await ha.wait(500);
      await ha.hide(card);
      assert.equal(ha.subscribers.size, 0);
    });

    test('does not ask for an update each time a device reports something', async () => {
      await ha.show(type, { entity });
      await ha.wait(5000);
      ha.calls = [];
      for (let i = 0; i < 5; i++) {
        ha.set(entity, 'off', { ...ha.states[entity].attributes, power: i });
        await ha.wait(1000);
      }
      assert.deepEqual(ha.called('homeassistant.update_entity'), []);
    });

    test('loads nothing from other sites, also when HA is opened on localhost', async () => {
      const card = await ha.show(type, { entity });
      const external = card.shadowRoot.querySelectorAll('[href^="http"], [src^="http"]');
      assert.deepEqual(Array.from(external, (el) => el.outerHTML), []);
    });
  });
}

test('an older card file loaded first does not break the slots cards', async () => {
  ha.close();
  ha = new FakeHA({
    entities: { 'switch.boiler': {}, 'climate.ac': { state: 'off', hvac_modes: ['off', 'cool'], fan_modes: ['auto'] } },
    before: 'window.ScheduleHelper = class {}; window.WeekdaySelector = class {};',
  });
  for (const type of ['homie-scheduler-boiler-slots', 'homie-scheduler-climate-slots']) {
    const card = await ha.show(type, { entity: CARDS[type] });
    assert.ok(card.shadowRoot.querySelector('.header-title'), type);
  }
});

for (const type of ['homie-scheduler-boiler-slots', 'homie-scheduler-climate-slots']) {
  describe(`${type}: names written by other people`, () => {
    const EVIL = '<img src=x onerror=alert(1)>"\'';

    test('are shown as text', async () => {
      const entity = CARDS[type];
      ha.set(entity, 'off', { ...ha.states[entity].attributes, friendly_name: EVIL });
      const action = { name: 'x.y', value: { hvac_mode: 'cool', fan_mode: EVIL } };
      ha.setBridge({ items: [{ id: 'a', entity_id: entity, enabled: true, time: '08:00', duration: 30, weekdays: EVERY_DAY, title: EVIL, service_start: action }] });
      const card = await ha.show(type, { entity, title: EVIL });
      assert.equal(card.shadowRoot.querySelectorAll('img').length, 0);
      assert.equal(card.shadowRoot.querySelector('.header-title').textContent.trim(), EVIL);
      assert.ok(card.shadowRoot.querySelector('.slot-name').textContent.startsWith(EVIL));
      assert.equal(card.shadowRoot.querySelector('.slot-card input[type="text"]').value, EVIL);
    });

    test('may contain dollar signs', async () => {
      const entity = CARDS[type];
      const action = { name: 'x.y', value: { hvac_mode: 'cool' } };
      ha.setBridge({ items: [{ id: 'a', entity_id: entity, enabled: true, time: '08:00', duration: 30, weekdays: EVERY_DAY, title: "A $& B $' C", service_start: action }] });
      const card = await ha.show(type, { entity });
      assert.ok(card.shadowRoot.querySelector('.slot-name').textContent.startsWith("A $& B $' C"));
    });
  });
}
