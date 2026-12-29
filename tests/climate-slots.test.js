const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { FakeHA, EVERY_DAY } = require('./fake-ha.js');

const TYPE = 'homie-scheduler-climate-slots';
const AC = { state: 'off', hvac_modes: ['off', 'cool', 'heat'], fan_modes: ['auto', 'low'], min_temp: 16, max_temp: 30 };
const slot = (id, entity_id, changes = {}, value = {}) => ({
  id, entity_id, enabled: true, time: '08:00', duration: 60, weekdays: EVERY_DAY,
  service_start: { name: 'climate.set_hvac_mode', value: { entity_id, hvac_mode: 'cool', temperature: 22, fan_mode: 'auto', ...value } },
  service_end: { name: 'climate.set_hvac_mode', value: { entity_id, hvac_mode: 'off' } },
  ...changes,
});

let ha;
const start = async (options = {}, entity = 'climate.a') => {
  ha = new FakeHA({ entities: { 'climate.a': AC, 'climate.b': AC }, ...options });
  return ha.show(TYPE, { entity });
};
afterEach(() => ha.close());

const field = (card, id, name) => card.shadowRoot.querySelector(`.slot-card[data-item-id="${id}"] [data-slot-form="${name}"]`);
const BOTH = ['climate.a', 'climate.b'];
const twoSlots = () => [slot('a', 'climate.a'), slot('b', 'climate.b', {}, { hvac_mode: 'heat', temperature: 25 })];

test('switching off the slot of one AC leaves the slot of another AC at the same time', async () => {
  const card = await start({ items: twoSlots() }, BOTH);
  card.shadowRoot.querySelector('.slot-card[data-item-id="a"] [data-action="toggle-item"]').click();
  await ha.wait(1500);
  assert.deepEqual(ha.items.map((i) => i.enabled), [false, true]);
});

test('a temperature change for one AC leaves another AC at the same time', async () => {
  const card = await start({ items: twoSlots() }, BOTH);
  ha.change(field(card, 'a', 'temp'), '20');
  await ha.wait(1500);
  assert.equal(ha.items[0].service_start.value.temperature, 20);
  assert.equal(ha.items[1].service_start.value.temperature, 25);
  assert.equal(ha.items[1].service_start.value.hvac_mode, 'heat');
});

test('a slot shared by two ACs is still changed for both', async () => {
  const card = await start({ items: [slot('a', 'climate.a'), slot('b', 'climate.b')] }, BOTH);
  assert.equal(card.shadowRoot.querySelectorAll('.slots-container .slot-card').length, 1);
  ha.change(field(card, 'a', 'temp'), '20');
  await ha.wait(1500);
  assert.deepEqual(ha.items.map((i) => i.service_start.value.temperature), [20, 20]);
  assert.deepEqual(ha.items.map((i) => i.service_start.value.entity_id), BOTH);
});

test('the duration can be taken away', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  const toggle = field(card, 'a', 'duration-enabled');
  toggle.checked = false;
  toggle.dispatchEvent(new ha.window.Event('change', { bubbles: true }));
  await ha.wait(1500);
  assert.ok(!('duration' in ha.items[0]));
  assert.ok(!('service_end' in ha.items[0]));
});

test('a slot can be changed to switch the AC off', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  ha.change(field(card, 'a', 'mode'), 'off');
  await ha.wait(1500);
  assert.equal(ha.items[0].service_start.value.hvac_mode, 'off');
  assert.ok(!('duration' in ha.items[0]));
});

test('a new slot added just before the hour gets a valid time', async () => {
  const card = await start({ now: '2026-12-28T10:58:30' });
  ha.click(card, '[data-action="open-add-popup"]');
  await ha.wait(100);
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  assert.equal(ha.items[0].time, '11:00');
});

test('a time that is not a multiple of 5 minutes is shown as it is', async () => {
  const card = await start({ items: [slot('a', 'climate.a', { time: '08:58' })] });
  assert.equal(field(card, 'a', 'time-minutes').value, '58');
});

test('a slot that could not be saved is reported and not shown', async () => {
  const card = await start();
  ha.failing.add('homie_scheduler.add_item');
  ha.click(card, '[data-action="open-add-popup"]');
  await ha.wait(100);
  ha.click(card, '[data-action="save-slot"]');
  await ha.wait(2000);
  const popup = card.shadowRoot.getElementById('add-popup');
  assert.equal(popup.style.display, 'flex');
  assert.match(popup.querySelector('.popup-error').textContent, /refused/);
  assert.equal(card.shadowRoot.querySelectorAll('.slots-container .slot-card').length, 0);
});

test('a change that could not be saved is reported in the slot', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  ha.failing.add('homie_scheduler.update_item');
  ha.change(field(card, 'a', 'temp'), '20');
  await ha.wait(2000);
  assert.match(card.shadowRoot.querySelector('.slot-card [data-slot-error]').textContent, /refused/);
  assert.equal(field(card, 'a', 'temp').value, '22');
});

test('a half-filled form survives changes that come from elsewhere', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  ha.click(card, '[data-action="open-add-popup"]');
  await ha.wait(100);
  const title = card.shadowRoot.querySelector('#add-popup [data-slot-form="title"]');
  title.value = 'Evening';
  ha.setBridge({ next_run: '2026-12-29T08:00:00+00:00' });
  await ha.wait(1000);
  assert.equal(card.shadowRoot.getElementById('add-popup').style.display, 'flex');
  assert.equal(card.shadowRoot.querySelector('#add-popup [data-slot-form="title"]').value, 'Evening');
});

test('a temperature changed on another device is shown', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  ha.setBridge({ items: [slot('a', 'climate.a', {}, { temperature: 27 })] });
  await ha.wait(500);
  assert.equal(field(card, 'a', 'temp').value, '27');
});

test('a slot keeps its mode while the AC is unavailable', async () => {
  const gone = { state: 'unavailable' };
  const card = await start({ entities: { 'climate.a': gone, 'climate.b': gone }, items: [slot('a', 'climate.a')] }, BOTH);
  card.shadowRoot.querySelector('.slot-card[data-item-id="a"] [data-action="toggle-expand"]')?.click();
  await ha.wait(300);
  assert.equal(field(card, 'a', 'mode').value, 'cool');
  ha.change(field(card, 'a', 'temp'), '20');
  await ha.wait(1500);
  assert.equal(ha.items[0].service_start.value.hvac_mode, 'cool');
});

test('a slot that could not be deleted is reported', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  ha.failing.add('homie_scheduler.delete_item');
  card.shadowRoot.querySelector('.slot-card [data-action="delete-item"]').click();
  await ha.wait(2000);
  assert.match(card.shadowRoot.querySelector('.slot-card [data-slot-error]').textContent, /refused/);
});

test('dragging the duration slider saves once, on release', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  const slider = () => card.shadowRoot.querySelector('.slot-card[data-item-id="a"] .duration-slider');
  for (const hours of ['2', '3', '4']) {
    slider().value = hours;
    slider().dispatchEvent(new ha.window.Event('input', { bubbles: true }));
    await ha.wait(100);
  }
  slider().dispatchEvent(new ha.window.Event('change', { bubbles: true }));
  await ha.wait(1500);
  assert.equal(ha.called('homie_scheduler.update_item').length, 1);
  assert.equal(ha.items[0].duration, 240);
});

test('an AC added to a slot gets its title', async () => {
  const card = await start({ items: [slot('a', 'climate.a', { title: 'Morning' })] }, BOTH);
  field(card, 'a', 'entities-trigger').click();
  await ha.wait(100);
  field(card, 'a', 'entities-wrap').querySelector('input[value="climate.b"]').click();
  ha.document.body.dispatchEvent(new ha.window.Event('mousedown', { bubbles: true }));
  await ha.wait(2000);
  assert.deepEqual(ha.items.map((i) => [i.entity_id, i.title]), [['climate.a', 'Morning'], ['climate.b', 'Morning']]);
});

test('the add form is limited to the temperatures of the AC', async () => {
  const card = await start();
  ha.click(card, '[data-action="open-add-popup"]');
  await ha.wait(100);
  const temp = card.shadowRoot.querySelector('#add-popup [data-slot-form="temp"]');
  assert.deepEqual([temp.min, temp.max], ['16', '30']);
});

for (const [name, entity] of [['one AC', 'climate.a'], ['one AC in a list', ['climate.a']], ['several ACs', BOTH]]) {
  test(`the add form offers the modes of the AC: ${name}`, async () => {
    const card = await start({}, entity);
    ha.click(card, '[data-action="open-add-popup"]');
    await ha.wait(300);
    const mode = card.shadowRoot.querySelector('#add-popup [data-slot-form="mode"]');
    assert.deepEqual(Array.from(mode.options, (o) => o.value), ['off', 'cool', 'heat']);
  });
}

test('a stored slot of a single AC offers all its modes', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  assert.deepEqual(Array.from(field(card, 'a', 'mode').options, (o) => o.value), ['off', 'cool', 'heat']);
  assert.equal(field(card, 'a', 'mode').value, 'cool');
});

test('a slot stays open while it is being edited', async () => {
  const card = await start({ items: [slot('a', 'climate.a')] });
  const isOpen = () => card.shadowRoot.querySelector('.slot-card[data-item-id="a"]').classList.contains('expanded');
  card.shadowRoot.querySelector('.slot-card[data-item-id="a"] [data-action="toggle-expand"]').click();
  assert.ok(isOpen());
  ha.change(field(card, 'a', 'temp'), '20');
  await ha.wait(1500);
  assert.ok(isOpen(), 'after the temperature');
  const toggle = field(card, 'a', 'duration-enabled');
  toggle.checked = false;
  toggle.dispatchEvent(new ha.window.Event('change', { bubbles: true }));
  await ha.wait(1500);
  assert.ok(isOpen(), 'after the duration');
  ha.change(field(card, 'a', 'mode'), 'off');
  await ha.wait(1500);
  assert.ok(isOpen(), 'after the mode');
});
