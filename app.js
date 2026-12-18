const {
  tiers, rates, recordingRate, recordingSize, resolutionProfiles, otherPresets, resolutionFields, example, estimate,
} = LectureBilling;
const element = id => document.getElementById(id);
const cards = element('groups');
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const exactMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 6,
});
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const names = { camera: 'Camera', screen: 'Screen share', audio: 'Audio' };
const profilesFor = (stream, group) => resolutionProfiles(stream.kind, group.id === 'teacher', element('class-type').value);
let state = example(0);
let id = 0;

for (const tier of tiers) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.id = `rate-${tier.id}`;
  input.type = 'number';
  input.min = '0';
  input.step = 'any';
  input.value = rates[tier.id];
  label.append(tier.label, input);
  element('rates').insertBefore(label, element('recording-rate').parentNode);
}
element('recording-rate').value = recordingRate;
element('recording-resolution').textContent = recordingSize.join(' × ');

const field = (root, name) => root.querySelector(`[data-field="${name}"]`);
const cardFor = group => cards.querySelector(`[data-group="${group.id}"]`);
const displayName = group => group.name.trim() || 'Unnamed group';

function setDefaultSize(stream, group) {
  const [profile] = profilesFor(stream, group);
  if (profile) Object.assign(stream, resolutionFields(profile));
}

function renderStream(group, stream) {
  const row = element('stream-template').content.firstElementChild.cloneNode(true);
  row.dataset.stream = stream.id;
  field(row, 'kind').value = stream.kind;
  const select = field(row, 'size');
  const optionFor = ([id, label, size]) => new Option(`${label} · ${size.join(' × ')}`, id);
  select.append(...profilesFor(stream, group).map(optionFor));
  const additional = otherPresets[stream.kind];
  if (additional) {
    const options = document.createElement('optgroup');
    options.label = 'Other resolutions';
    options.append(...additional.map(optionFor));
    select.append(options);
  }
  select.add(new Option('Custom size', 'custom'));
  select.value = stream.profile ?? 'custom';
  row.querySelector('.size-label').hidden = stream.kind === 'audio';
  row.querySelector('.dimensions').hidden = stream.kind === 'audio' || select.value !== 'custom';
  field(row, 'width').value = Number.isFinite(stream.width) ? stream.width : '';
  field(row, 'height').value = Number.isFinite(stream.height) ? stream.height : '';
  const publisherCount = field(row, 'cameraPublishers');
  publisherCount.value = stream.cameraPublishers ?? '';
  publisherCount.closest('label').hidden = group.id === 'teacher' || stream.kind !== 'camera';
  setPublisherLimit(publisherCount, group.count);
  row.querySelector('.stream-minutes').hidden = stream.kind === 'audio';
  row.querySelector('.minutes-label').textContent = stream.kind === 'screen' ? 'Minutes shared' :
    group.id === 'teacher' ? 'Minutes with camera on' : 'Minutes on stage with video';
  field(row, 'minutes').value = Number.isFinite(stream.minutes) ? stream.minutes : '';
  row.querySelector('[data-action="remove-stream"]').ariaLabel = `Remove ${names[stream.kind].toLowerCase()} from ${displayName(group)}`;
  return row;
}

function renderSubscriptions() {
  for (const group of state.groups) {
    const list = cardFor(group).querySelector('.subscriptions');
    const choices = [];
    for (const owner of state.groups) {
      if (owner === group && owner.count <= 1) continue;
      for (const [index, stream] of owner.streams.entries()) {
        const label = document.createElement('label');
        label.className = 'check';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.dataset.subscription = stream.id;
        input.checked = group.subscriptions.includes(stream.id);
        const ownerLabel = owner === group ? 'Other users in this group' : displayName(owner);
        const resolution = stream.kind === 'audio' ? '' :
          ` · ${Number.isFinite(stream.width) ? stream.width : '?'} × ${Number.isFinite(stream.height) ? stream.height : '?'}`;
        const streamNumber = owner.streams.length > 1 ? ` ${index + 1}` : '';
        label.append(input, `${ownerLabel} · ${names[stream.kind]}${streamNumber}${resolution}`);
        choices.push(label);
      }
    }
    if (!choices.length) {
      const text = document.createElement('p');
      text.className = 'hint';
      text.textContent = 'No other streams available.';
      choices.push(text);
    }
    list.replaceChildren(...choices);
  }
}

function renderGroup(group) {
  const card = element('group-template').content.firstElementChild.cloneNode(true);
  card.dataset.group = group.id;
  const title = card.querySelector('h2');
  title.id = `group-${group.id}`;
  title.textContent = displayName(group);
  card.setAttribute('aria-labelledby', title.id);
  field(card, 'name').value = group.name;
  field(card, 'count').value = group.count;
  if (group.id === 'teacher') {
    field(card, 'count').readOnly = true;
    card.querySelector('.remove-user').hidden = true;
  } else {
    card.querySelector('.remove-user').ariaLabel = `Remove ${displayName(group)}`;
  }
  const list = card.querySelector('.streams');
  if (group.streams.length) {
    list.replaceChildren(...group.streams.map(stream => renderStream(group, stream)));
  } else {
    const text = document.createElement('p');
    text.className = 'hint';
    text.textContent = 'No streams published.';
    list.append(text);
  }
  return card;
}

function setPublisherLimit(input, count) {
  if (Number.isSafeInteger(count) && count >= 1) input.max = count;
  else input.removeAttribute('max');
}

function renderGroups() {
  cards.replaceChildren(...state.groups.map(renderGroup));
  renderSubscriptions();
}

function syncDuration() {
  const slider = element('duration-slider');
  if (Number.isFinite(state.duration)) {
    slider.max = Math.min(1440, Math.max(240, Math.ceil(state.duration)));
    slider.value = state.duration;
  }
}

function load(scenario) {
  state = scenario;
  applyClassType();
  element('minutes').value = state.duration;
  syncDuration();
  renderGroups();
  calculate();
}

function applyClassType() {
  const teacher = state.groups.find(group => group.id === 'teacher');
  if (!teacher) return;
  for (const stream of teacher.streams) {
    if (stream.kind !== 'camera') continue;
    const profile = profilesFor(stream, teacher).find(([id]) => id === stream.profile);
    if (profile) Object.assign(stream, resolutionFields(profile));
  }
}

function calculate() {
  let result;
  const record = element('record').checked;
  const lectures = element('lecture-count').valueAsNumber;
  const webRate = element('recording-rate').valueAsNumber;
  try {
    result = estimate({
      ...state,
      groups: state.groups.map(group => ({ ...group, name: displayName(group) })),
      rates: Object.fromEntries(tiers.map(({ id }) => [id, element(`rate-${id}`).valueAsNumber])),
      record,
      recordingRate: webRate,
      lectures,
    });
  } catch (error) {
    element('error').textContent = error.message;
    element('error').hidden = false;
    element('total').textContent = '—';
    element('total-detail').textContent = 'Check the highlighted message below';
    element('tier-results').hidden = true;
    for (const summary of cards.querySelectorAll('.group-summary')) summary.replaceChildren();
    return;
  }
  element('error').hidden = true;
  element('tier-results').hidden = false;
  element('total').textContent = money.format(result.total);
  element('total-detail').textContent = record ?
    `${money.format(result.live)} live · ${money.format(result.recording)} recording` : 'Live usage only';

  const tiersToShow = [...result.tierTotals];
  if (record) tiersToShow.push({ label: 'HD recording', minutes: state.duration, rate: webRate, cost: result.recording });
  const tierRows = tiersToShow.map(tier => {
    const tr = document.createElement('tr');
    for (const value of [tier.label, number.format(tier.minutes), exactMoney.format(tier.rate), exactMoney.format(tier.cost)]) {
      tr.insertCell().textContent = value;
    }
    if (tier.minutes && (tier.label === '2K' || tier.label === '2K+')) tr.cells[0].className = 'higher-tier';
    return tr;
  });
  element('tier-rows').replaceChildren(...tierRows);
  element('projection-count').textContent = `${number.format(lectures)} ${lectures === 1 ? 'lecture' : 'lectures'}`;
  element('projected-cost').textContent = money.format(result.projected);

  for (const group of result.summaries) {
    const summary = cardFor(group).querySelector('.group-summary');
    const heading = document.createElement('h3');
    heading.textContent = 'Usage summary';
    const total = document.createElement('strong');
    total.textContent = money.format(group.cost);
    const bar = document.createElement('div');
    bar.className = 'section-header';
    bar.append(heading, total);
    const table = document.createElement('table');
    const header = table.createTHead().insertRow();
    for (const text of ['Estimated window', 'Users', 'Pixels / user', 'Tier', 'User-min', 'Cost']) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = text;
      header.append(cell);
    }
    const body = table.createTBody();
    for (const row of group.rows) {
      const tr = body.insertRow();
      for (const value of [
        `${number.format(row.start)}–${number.format(row.end)} min`,
        number.format(row.users),
        number.format(row.pixels),
        row.tier,
        number.format(row.minutes),
        exactMoney.format(row.cost),
      ]) tr.insertCell().textContent = value;
      if (row.tier === '2K' || row.tier === '2K+') tr.cells[3].className = 'higher-tier';
    }
    summary.replaceChildren(bar, table);
  }
}

cards.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const card = button.closest('.card');
  const group = state.groups.find(item => item.id === card.dataset.group);
  if (button.dataset.action === 'add-stream') {
    const stream = { id: `stream-${++id}`, kind: 'camera' };
    setDefaultSize(stream, group);
    group.streams.push(stream);
    for (const subscriber of state.groups) subscriber.subscriptions.push(stream.id);
    renderGroups();
    field(cardFor(group).querySelector(`[data-stream="${stream.id}"]`), 'kind').focus();
  } else {
    let removed;
    if (button.dataset.action === 'remove-user') {
      if (group.id === 'teacher') return;
      removed = group.streams;
      state.groups = state.groups.filter(item => item !== group);
    } else {
      const streamId = button.closest('.stream').dataset.stream;
      removed = group.streams.filter(stream => stream.id === streamId);
      group.streams = group.streams.filter(stream => stream.id !== streamId);
    }
    for (const subscriber of state.groups) {
      subscriber.subscriptions = subscriber.subscriptions.filter(key => !removed.some(stream => stream.id === key));
    }
    renderGroups();
    (cardFor(group)?.querySelector('[data-action="add-stream"]') ?? element('add-user')).focus();
  }
  calculate();
});

cards.addEventListener('input', event => {
  const input = event.target;
  const card = input.closest('.card');
  const group = state.groups.find(item => item.id === card.dataset.group);
  const row = input.closest('.stream');
  const key = input.dataset.field;
  if (input.dataset.subscription) {
    const stream = input.dataset.subscription;
    if (input.checked) group.subscriptions.push(stream);
    else group.subscriptions = group.subscriptions.filter(id => id !== stream);
  } else if (row) {
    const stream = group.streams.find(item => item.id === row.dataset.stream);
    if (key === 'kind' || key === 'size') {
      if (key === 'kind') {
        stream.kind = input.value;
        setDefaultSize(stream, group);
      } else {
        if (input.value === 'custom') {
          stream.profile = 'custom';
        } else {
          const profile = [...profilesFor(stream, group), ...otherPresets[stream.kind]]
            .find(([id]) => id === input.value);
          Object.assign(stream, resolutionFields(profile));
        }
      }
      const updated = renderStream(group, stream);
      row.replaceWith(updated);
      field(updated, key).focus();
      renderSubscriptions();
    } else {
      const optional = key === 'minutes' || key === 'cameraPublishers';
      stream[key] = optional && input.value === '' && !input.validity.badInput ? null : input.valueAsNumber;
      if (key === 'width' || key === 'height') renderSubscriptions();
    }
  } else if (key === 'name') {
    group.name = input.value;
    card.querySelector('h2').textContent = displayName(group);
    card.querySelector('.remove-user').ariaLabel = `Remove ${displayName(group)}`;
    renderSubscriptions();
  } else if (key === 'count') {
    group.count = input.valueAsNumber;
    for (const publisherCount of card.querySelectorAll('[data-field="cameraPublishers"]')) {
      setPublisherLimit(publisherCount, group.count);
    }
    renderSubscriptions();
  }
  calculate();
});

element('add-user').addEventListener('click', () => {
  const next = ++id;
  const group = {
    id: `user-${next}`, name: `User group ${state.groups.length + 1}`, count: 1, streams: [],
    subscriptions: state.groups.flatMap(owner => owner.streams.map(stream => stream.id)),
  };
  state.groups.push(group);
  renderGroups();
  field(cardFor(group), 'name').select();
  calculate();
});
element('reset').addEventListener('click', () => {
  const clean = example(0);
  clean.groups[0].streams = [];
  clean.groups.pop();
  load(clean);
});
element('class-type').addEventListener('change', () => {
  applyClassType();
  renderGroups();
  calculate();
});
element('lecture-count').addEventListener('input', calculate);
element('minutes').addEventListener('input', event => {
  state.duration = event.target.valueAsNumber;
  syncDuration();
  calculate();
});
element('duration-slider').addEventListener('input', event => {
  state.duration = event.target.valueAsNumber;
  element('minutes').value = state.duration;
  calculate();
});
element('rates').addEventListener('input', calculate);
element('record').addEventListener('change', calculate);
load(state);
