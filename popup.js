const toggle = document.getElementById('toggle-ext');
const statusText = document.getElementById('status-text');
const statusDetail = document.getElementById('status-detail');
const errorText = document.getElementById('error-text');
let enabled = true;
let saving = false;

document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`;

// The content script already defaults to enabled; opening the popup only needs a read.
chrome.storage.local.get({ extensionEnabled: true }, (data) => {
  if (chrome.runtime.lastError) {
    document.body.dataset.state = 'error';
    statusText.textContent = 'Settings unavailable';
    statusDetail.textContent = 'Reopen the popup to try again.';
    return;
  }

  enabled = data.extensionEnabled !== false;
  renderState(enabled);
  toggle.disabled = false;
});

toggle.addEventListener('change', () => {
  if (saving) {
    toggle.checked = enabled;
    return;
  }

  const previousEnabled = enabled;
  enabled = toggle.checked;
  setSaving(true);
  errorText.hidden = true;
  renderState(enabled);

  chrome.storage.local.set({ extensionEnabled: enabled }, () => {
    if (chrome.runtime.lastError) {
      enabled = previousEnabled;
      renderState(enabled);
      showError("Couldn't save your setting. Please try again.");
      setSaving(false);
      return;
    }

    chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] }, (tabs) => {
      if (chrome.runtime.lastError) {
        showError('Setting saved. Reload open pages to apply it.');
      } else {
        for (const tab of tabs) {
          if (!Number.isInteger(tab.id)) continue;
          chrome.tabs.sendMessage(tab.id, { action: 'toggleExtension', isEnabled: enabled }, () => {
            // Pages without a content script (e.g. the Chrome Web Store) cannot receive messages.
            void chrome.runtime.lastError;
          });
        }
      }
      setSaving(false);
    });
  });
});

function renderState(isEnabled) {
  toggle.checked = isEnabled;
  document.body.dataset.state = isEnabled ? 'on' : 'off';
  statusText.textContent = isEnabled ? 'Ad blocking is on' : 'Ad blocking is paused';
  statusDetail.textContent = isEnabled
    ? 'Fewer distractions. More space for what matters.'
    : 'Ads can appear again while you browse.';
}

function showError(message) {
  errorText.textContent = message;
  errorText.hidden = false;
}

function setSaving(isSaving) {
  saving = isSaving;
  // Keep the switch focusable so keyboard users can toggle again after saving.
  toggle.setAttribute('aria-disabled', String(isSaving));
}
