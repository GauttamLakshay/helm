const el = id => document.getElementById(id);
let pair;
function applyPair(value) {
  if (!value || !/^http:\/\/127\.0\.0\.1:\d+$/.test(value.url) || !/^[a-f0-9]{64}$/.test(value.key)) throw Error('Invalid pairing code.');
  pair = value;
  el('project').textContent = value.name;
  document.querySelector('details').open = false;
}
el('link').onclick = async () => {
  try {
    applyPair(JSON.parse(el('code').value));
    el('code').value = '';
    el('answer').textContent = '';
    el('status').textContent = '';
    await chrome.storage.session.set({pair});
  } catch { el('status').textContent = 'Copy a fresh session code from Local Relay.'; }
};
chrome.windows.getCurrent().then(async win => {
  const key = 'draft'+win.id;
  function useDraft(text) {
    if (!text) return;
    el('task').value = text;
    chrome.storage.session.remove(key);
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session') useDraft(changes[key]?.newValue);
  });
  const saved = await chrome.storage.session.get(['pair',key]);
  if (saved.pair) applyPair(saved.pair);
  useDraft(saved[key]);
});
el('send').onclick = async () => {
  const prompt = el('task').value.trim();
  if (!pair || !prompt) { el('status').textContent = 'Pair a project and enter a task.'; return; }
  el('send').disabled = el('link').disabled = true;
  el('status').textContent = 'Waiting for Helm · check desktop for approvals';
  el('answer').textContent = '';
  try {
    const resp = await fetch(pair.url+'/v1/panel', {
      method:'POST',redirect:'error',credentials:'omit',headers:{Authorization:'Bearer '+pair.key,'Content-Type':'application/json'},
      body:JSON.stringify({prompt,includeContext:el("context").checked,target:el('host').value.trim() || 'auto',model:el('model').value.trim() || undefined})
    });
    const result = await resp.json();
    if (!resp.ok) { el('status').textContent = result.error; return; }
    el('status').textContent = result.host+' · '+result.model+(result.reportedModel ? ' · reported' : ' · requested');
    el('answer').textContent = result.text;
  } catch { el('status').textContent = 'Cannot reach Helm. Check the desktop app and pairing.'; }
  finally { el('send').disabled = el('link').disabled = false; }
};
