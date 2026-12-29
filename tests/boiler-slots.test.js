const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { FakeHA, EVERY_DAY } = require('./fake-ha.js');

const TYPE = 'homie-scheduler-boiler-slots';
const ENTITY = 'switch.boiler';
const slot = (id, changes = {}) => ({
  id, entity_id: ENTITY, enabled: true, time: '08:00', duration: 30, weekdays: EVERY_DAY,
  service_start: { name: 'switch.turn_on', value: { entity_id: ENTITY } },
  service_end: { name: 'switch.turn_off', value: { entity_id: ENTITY } },
  ...changes,
});

let ha;
const start = async (options = {}, entity = ENTITY) => {
  ha = new FakeHA({ entities: { [ENTITY]: {}, 'input_boolean.pump': {} }, ...options });
  return ha.show(TYPE, { entity });
};
afterEach(() => ha.close());

const popup = (card) => card.shadowRoot.getElementById('add-popup');
const slotCard = (card, id) => card.shadowRoot.querySelector(`.slot-card[data-item-id="${id}"]`);

test('a new slot gets the days chosen for it, not those of the first slot', async () => {
  const card = await start({ items: [slot('a', { weekdays: [0, 1, 2, 3, 4] })] });
  ha.click(card, '[data-action="open-add-popup"]');
  popup(card).querySelector('[data-mode="custom"]').click();
  popup(card).querySelector('[data-day="5"]').click();
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  assert.deepEqual(ha.items[1].weekdays, [5]);
});

test('choosing days for a new slot does not touch the days shown in other slots', async () => {
  const card = await start({ items: [slot('a', { weekdays: [0, 1, 2, 3, 4] })] });
  ha.click(card, '[data-action="open-add-popup"]');
  popup(card).querySelector('[data-mode="custom"]').click();
  assert.equal(slotCard(card, 'a').querySelector('.weekday-mode-btn.active')?.dataset.mode, 'weekdays');
});

test('a new slot added just before the hour gets a valid time', async () => {
  const card = await start({ now: '2026-12-28T10:58:30' });
  ha.click(card, '[data-action="open-add-popup"]');
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  assert.equal(ha.items[0].time, '11:00');
});

test('a new slot added just before midnight gets a valid time', async () => {
  const card = await start({ now: '2026-12-28T23:58:30' });
  ha.click(card, '[data-action="open-add-popup"]');
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  assert.equal(ha.items[0].time, '00:00');
});

test('a time that is not a multiple of 5 minutes is shown as it is', async () => {
  const card = await start({ items: [slot('a', { time: '08:58' })] });
  assert.equal(slotCard(card, 'a').querySelector('.slot-time-minutes').value, '58');
  ha.change(slotCard(card, 'a').querySelector('.slot-time-hours'), '09');
  await ha.wait(1000);
  assert.equal(ha.items[0].time, '09:58');
});

test('a slot that could not be saved is reported and not shown', async () => {
  const card = await start();
  ha.failing.add('homie_scheduler.add_item');
  ha.click(card, '[data-action="open-add-popup"]');
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  assert.equal(popup(card).style.display, 'flex');
  assert.match(popup(card).querySelector('.popup-error').textContent, /refused/);
  assert.equal(card.shadowRoot.querySelectorAll('.slots-container .slot-card').length, 0);
});

test('a change that could not be saved is reported in the slot', async () => {
  const card = await start({ items: [slot('a')] });
  ha.failing.add('homie_scheduler.update_item');
  ha.change(slotCard(card, 'a').querySelector('.slot-time-hours'), '09');
  await ha.wait(2000);
  assert.match(slotCard(card, 'a').querySelector('[data-slot-error]').textContent, /refused/);
  assert.equal(slotCard(card, 'a').querySelector('.slot-time-hours').value, '08');
});

test('a slot cannot be moved onto an identical one', async () => {
  const card = await start({ items: [slot('a'), slot('b', { time: '09:00' })] });
  ha.change(slotCard(card, 'b').querySelector('.slot-time-hours'), '08');
  await ha.wait(1000);
  assert.equal(ha.items[1].time, '09:00');
  assert.match(slotCard(card, 'b').querySelector('[data-slot-error]').textContent, /already exists/);
});

test('a half-filled form survives changes that come from elsewhere', async () => {
  const card = await start({ items: [slot('a')] });
  ha.click(card, '[data-action="open-add-popup"]');
  card.shadowRoot.getElementById('popup-title').value = 'Evening';
  ha.setBridge({ next_run: '2026-12-29T08:00:00+00:00', items: [slot('a'), slot('b', { time: '12:00' })] });
  await ha.wait(1000);
  assert.equal(popup(card).style.display, 'flex');
  assert.equal(card.shadowRoot.getElementById('popup-title').value, 'Evening');
  popup(card).querySelector('.popup-button.cancel').click();
  await ha.wait(100);
  assert.ok(slotCard(card, 'b'), 'the other slot appears once the form is closed');
});

test('a title changed on another device is shown', async () => {
  const card = await start({ items: [slot('a', { title: 'Old' })] });
  ha.setBridge({ items: [slot('a', { title: 'New' })] });
  await ha.wait(500);
  assert.equal(slotCard(card, 'a').querySelector('.slot-name').textContent, 'New');
});

test('slots of devices that are not switches use a service of their own domain', async () => {
  const card = await start({}, 'input_boolean.pump');
  ha.click(card, '[data-action="open-add-popup"]');
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  assert.equal(ha.items[0].service_start.name, 'input_boolean.turn_on');
  assert.equal(ha.items[0].service_end.name, 'input_boolean.turn_off');
});

test('switching a slot off and on again is saved', async () => {
  const card = await start({ items: [slot('a')] });
  slotCard(card, 'a').querySelector('[data-action="toggle-item"]').click();
  await ha.wait(1000);
  assert.equal(ha.items[0].enabled, false);
  assert.ok(slotCard(card, 'a').classList.contains('disabled'));
  slotCard(card, 'a').querySelector('[data-action="toggle-item"]').click();
  await ha.wait(1000);
  assert.equal(ha.items[0].enabled, true);
});

test('a deleted slot disappears', async () => {
  const card = await start({ items: [slot('a'), slot('b', { time: '09:00' })] });
  slotCard(card, 'a').querySelector('[data-action="delete-item"]').click();
  await ha.wait(2000);
  assert.deepEqual(ha.items.map((i) => i.id), ['b']);
  assert.equal(slotCard(card, 'a'), null);
});

test('a new slot can run for any allowed number of minutes', async () => {
  const card = await start();
  ha.click(card, '[data-action="open-add-popup"]');
  await ha.wait(100);
  const input = popup(card).querySelector('.duration-input');
  assert.deepEqual([input.min, input.max], ['15', '1440']);
  ha.change(input, '45');
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  assert.equal(ha.items[0].duration, 45);
});

test('the slider of a new slot covers the allowed minutes', async () => {
  const card = await start();
  ha.setBridge({ entity_max_runtime: { [ENTITY]: 60 } });
  await ha.wait(200);
  ha.click(card, '[data-action="open-add-popup"]');
  await ha.wait(100);
  const slider = popup(card).querySelector('.duration-slider');
  slider.value = slider.max;
  slider.dispatchEvent(new ha.window.Event('input', { bubbles: true }));
  assert.equal(popup(card).querySelector('.duration-input').value, '60');
});

test('the duration of a stored slot can be changed', async () => {
  const card = await start({ items: [slot('a')] });
  const input = slotCard(card, 'a').querySelector('.duration-input');
  input.value = '45';
  input.dispatchEvent(new ha.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new ha.window.Event('blur'));
  await ha.wait(1000);
  assert.equal(ha.items[0].duration, 45);
});
