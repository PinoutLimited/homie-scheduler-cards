const { afterEach, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { FakeHA } = require('./fake-ha.js');

const TYPE = 'homie-scheduler-boiler-status';
const MINUTE = 60_000;

let ha;
beforeEach(() => { ha = new FakeHA({ entities: { 'switch.boiler': {}, 'input_boolean.pump': {} } }); });
afterEach(() => ha.close());

test('does not switch off a run started by hand at the end of an old button run', async () => {
  ha.set('switch.boiler', 'on');
  const button = { button_id: 'b', timer_end: Date.now() + 30 * MINUTE, duration: 30 };
  ha.setBridge({ active_buttons: { 'switch.boiler': button } });
  await ha.show(TYPE, { entity: 'switch.boiler' });
  await ha.wait(5 * MINUTE);
  ha.set('switch.boiler', 'off');
  ha.setBridge({ active_buttons: {} });
  await ha.wait(5 * MINUTE);
  ha.set('switch.boiler', 'on');
  await ha.wait(30 * MINUTE);
  assert.equal(ha.states['switch.boiler'].state, 'on');
});

test('shows what changed while the dashboard was closed', async () => {
  const card = await ha.show(TYPE, { entity: 'switch.boiler' });
  ha.setBridge({ entity_max_runtime: { 'switch.boiler': 60 } });
  await ha.wait(500);
  await ha.hide(card);
  ha.setBridge({ entity_max_runtime: { 'switch.boiler': 90 } });
  await ha.showAgain(card);
  assert.match(card.shadowRoot.querySelector('.max-time').textContent, /1 h 30 min/);
});

test('the icon switches devices that are not switches', async () => {
  const card = await ha.show(TYPE, { entity: 'input_boolean.pump' });
  ha.click(card, '[data-action="toggle"]');
  await ha.wait(1000);
  assert.equal(ha.states['input_boolean.pump'].state, 'on');
  ha.click(card, '[data-action="toggle"]');
  await ha.wait(1000);
  assert.equal(ha.states['input_boolean.pump'].state, 'off');
});

test('counts down to the end that the integration gives', async () => {
  ha.set('switch.boiler', 'on');
  ha.setBridge({ max_runtime_turn_off_times: { 'switch.boiler': Date.now() + 10 * MINUTE } });
  const card = await ha.show(TYPE, { entity: 'switch.boiler' });
  await ha.wait(MINUTE);
  assert.match(card.shadowRoot.textContent, /Will be off in 8m 5\ds/);
});
