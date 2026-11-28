const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'popup.js'), 'utf8');

function openPopup() {
  const elements = Object.fromEntries(
    ['toggle-ext', 'status-text', 'status-detail', 'error-text', 'version'].map((id) => [id, {
      textContent: '',
      hidden: id === 'error-text',
      disabled: id === 'toggle-ext',
      checked: false,
      attributes: {},
      addEventListener(event, handler) { this[event] = handler; },
      setAttribute(name, value) { this.attributes[name] = value; },
    }])
  );
  const body = { dataset: { state: 'loading' } };
  const calls = { reads: [], writes: [], queries: [], messages: [], handledErrors: 0 };
  let lastError;
  const chrome = {
    runtime: {
      getManifest: () => ({ version: '1.0' }),
      get lastError() {
        if (lastError) calls.handledErrors++;
        return lastError;
      },
    },
    storage: { local: {
      get(defaults, callback) { calls.reads.push({ defaults, callback }); },
      set(value, callback) { calls.writes.push({ value, callback }); },
    } },
    tabs: {
      query(filter, callback) { calls.queries.push({ filter, callback }); },
      sendMessage(id, message, callback) { calls.messages.push({ id, message, callback }); },
    },
  };
  runInNewContext(source, { chrome, document: { body, getElementById: (id) => elements[id] } });

  function complete(request, value, error) {
    lastError = error ? { message: error } : undefined;
    try { request.callback(value); } finally { lastError = undefined; }
  }

  return {
    elements, body, calls, complete,
    toggle: elements['toggle-ext'],
    load(value = {}) { complete(calls.reads[0], { ...calls.reads[0].defaults, ...value }); },
    change() {
      if (elements['toggle-ext'].disabled) return;
      elements['toggle-ext'].checked = !elements['toggle-ext'].checked;
      elements['toggle-ext'].change();
    },
  };
}

test('opening waits for storage, defaults to enabled, and does no writes or tab work', () => {
  const popup = openPopup();
  assert.equal(popup.toggle.disabled, true);
  popup.change();
  assert.equal(popup.calls.writes.length, 0);
  popup.load();
  assert.equal(popup.calls.reads.length, 1);
  assert.equal(popup.toggle.disabled, false);
  assert.equal(popup.toggle.checked, true);
  assert.equal(popup.body.dataset.state, 'on');
  assert.equal(popup.elements.version.textContent, 'v1.0');
  assert.equal(popup.calls.writes.length, 0);
  assert.equal(popup.calls.queries.length, 0);
  assert.equal(popup.calls.messages.length, 0);
});

test('a saved disabled preference is respected', () => {
  const popup = openPopup();
  popup.load({ extensionEnabled: false });
  assert.equal(popup.toggle.checked, false);
  assert.equal(popup.body.dataset.state, 'off');
  assert.match(popup.elements['status-text'].textContent, /paused/);
});

test('toggle feedback is immediate, repeated input is ignored, and tabs update after saving', () => {
  const popup = openPopup();
  popup.load();
  popup.change();
  assert.equal(popup.body.dataset.state, 'off');
  assert.equal(popup.toggle.disabled, false, 'saving must not remove keyboard focus');
  assert.equal(popup.toggle.attributes['aria-disabled'], 'true');
  assert.equal(popup.calls.writes[0].value.extensionEnabled, false);
  assert.equal(popup.calls.queries.length, 0);
  popup.change();
  assert.equal(popup.toggle.checked, false);
  assert.equal(popup.calls.writes.length, 1);

  popup.complete(popup.calls.writes[0]);
  assert.deepEqual(Array.from(popup.calls.queries[0].filter.url), ['http://*/*', 'https://*/*', 'file:///*']);
  popup.complete(popup.calls.queries[0], [{ id: 3 }, {}, { id: 9 }]);
  assert.deepEqual(popup.calls.messages.map(({ id }) => id), [3, 9]);
  for (const { message } of popup.calls.messages) {
    assert.equal(message.action, 'toggleExtension');
    assert.equal(message.isEnabled, false);
  }
  assert.equal(popup.toggle.attributes['aria-disabled'], 'false');
  popup.complete(popup.calls.messages[0], undefined, 'Receiving end does not exist');
  assert.equal(popup.calls.handledErrors, 1);

  popup.change();
  assert.equal(popup.body.dataset.state, 'on');
  popup.complete(popup.calls.writes[1]);
  popup.complete(popup.calls.queries[1], [{ id: 3 }]);
  assert.equal(popup.calls.messages[2].message.isEnabled, true);
});

test('a failed save restores the previous setting and permits a retry', () => {
  const popup = openPopup();
  popup.load({ extensionEnabled: false });
  popup.change();
  popup.complete(popup.calls.writes[0], undefined, 'Storage write failed');
  assert.equal(popup.body.dataset.state, 'off');
  assert.equal(popup.toggle.checked, false);
  assert.equal(popup.toggle.attributes['aria-disabled'], 'false');
  assert.equal(popup.elements['error-text'].hidden, false);
  assert.match(popup.elements['error-text'].textContent, /try again/);
  assert.equal(popup.calls.queries.length, 0);
  popup.change();
  assert.equal(popup.elements['error-text'].hidden, true);
  popup.complete(popup.calls.writes[1]);
  popup.complete(popup.calls.queries[0], []);
  assert.equal(popup.body.dataset.state, 'on');
  assert.equal(popup.toggle.attributes['aria-disabled'], 'false');
});

test('a failed read keeps the control disabled and explains how to recover', () => {
  const popup = openPopup();
  popup.complete(popup.calls.reads[0], undefined, 'Storage read failed');
  assert.equal(popup.toggle.disabled, true);
  assert.equal(popup.body.dataset.state, 'error');
  assert.match(popup.elements['status-detail'].textContent, /Reopen/);
  assert.equal(popup.calls.writes.length, 0);
});

test('a tab query failure preserves the saved state and shows reload guidance', () => {
  const popup = openPopup();
  popup.load();
  popup.change();
  popup.complete(popup.calls.writes[0]);
  popup.complete(popup.calls.queries[0], undefined, 'Could not query tabs');
  assert.equal(popup.body.dataset.state, 'off');
  assert.equal(popup.toggle.attributes['aria-disabled'], 'false');
  assert.equal(popup.elements['error-text'].hidden, false);
  assert.match(popup.elements['error-text'].textContent, /Setting saved/);
  assert.equal(popup.calls.messages.length, 0);
});
