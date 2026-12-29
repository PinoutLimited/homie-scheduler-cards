const { afterEach, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { FakeHA } = require('./fake-ha.js');

const TYPE = 'homie-scheduler-boiler-button';
const MINUTE = 60_000;
const press = (card) => card.shadowRoot.querySelector('[data-action="run-schedule"]:not(.hidden)').click();

let ha;
beforeEach(() => { ha = new FakeHA({ entities: { 'switch.boiler': {}, 'input_boolean.pump': {} } }); });
afterEach(() => ha.close());

test('a press starts the device and gives its end to the integration', async () => {
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(1000);
  assert.equal(ha.states['switch.boiler'].state, 'on');
  const [button] = ha.called('homie_scheduler.set_active_button');
  assert.equal(button.duration, 30);
  assert.equal(button.entity_id, 'switch.boiler');
});

test('the end is up to the integration: the browser does not switch off', async () => {
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(31 * MINUTE);
  assert.deepEqual(ha.called('switch.turn_off'), []);
});

test('a run started by hand after the button was cancelled is left alone', async () => {
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(10 * MINUTE);
  ha.set('switch.boiler', 'off');
  await ha.wait(5 * MINUTE);
  ha.set('switch.boiler', 'on');
  await ha.wait(20 * MINUTE);
  assert.equal(ha.states['switch.boiler'].state, 'on');
});

test('a reopened dashboard does not switch off either', async () => {
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(MINUTE);
  await ha.hide(card);
  await ha.showAgain(card);
  await ha.wait(31 * MINUTE);
  assert.deepEqual(ha.called('switch.turn_off'), []);
});

test('without a registered end the device is not switched on', async () => {
  ha.failing.add('homie_scheduler.set_active_button');
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(2000);
  assert.deepEqual(ha.called('switch.turn_on'), []);
});

test('the end is registered before the device is switched on', async () => {
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(1000);
  const names = ha.calls.map((c) => c.name).filter((n) => /set_active_button|turn_on/.test(n));
  assert.deepEqual(names, ['homie_scheduler.set_active_button', 'switch.turn_on']);
});

test('a refused switch-on clears the button again', async () => {
  ha.failing.add('switch.turn_on');
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(1000);
  assert.equal(ha.called('homie_scheduler.clear_active_button').length, 1);
});

test('a second press switches off', async () => {
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 30 });
  press(card);
  await ha.wait(1000);
  press(card);
  await ha.wait(1000);
  assert.equal(ha.states['switch.boiler'].state, 'off');
});

test('works for devices that are not switches', async () => {
  const card = await ha.show(TYPE, { entity: 'input_boolean.pump', duration: 30 });
  press(card);
  await ha.wait(1000);
  assert.equal(ha.states['input_boolean.pump'].state, 'on');
  press(card);
  await ha.wait(1000);
  assert.equal(ha.states['input_boolean.pump'].state, 'off');
});

test('shows the time it will really run when the limit is shorter', async () => {
  ha.setBridge({ entity_max_runtime: { 'switch.boiler': 20 } });
  const card = await ha.show(TYPE, { entity: 'switch.boiler', duration: 45 });
  assert.equal(card.shadowRoot.querySelector('.duration-number').textContent, '20');
});
