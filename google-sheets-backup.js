(() => {
  const panel = document.getElementById('sheetsBackup');
  if (!panel || window.ReactNativeWebView) return;
  panel.hidden = false;
  const status = document.getElementById('sheetsStatus');
  const backup = document.getElementById('sheetsSave');
  const restore = document.getElementById('sheetsRestore');
  const clientId = document.querySelector('meta[name="speedometer-google-client-id"]')?.content;
  const endpoint = document.querySelector('meta[name="speedometer-sheets-sync-endpoint"]')?.content;
  const ownerLinkKey = 'speedometer-sheets-owner-link-v1';
  const ownerFields = document.getElementById('sheetsOwnerFields');
  const ownerCodeInput = document.getElementById('sheetsOwnerCode');
  let ownerCode = '';
  let ownerLinkSaved = false;
  const readLocal = key => {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
  };
  const scope = 'https://www.googleapis.com/auth/drive.file';
  const stateKey = 'speedometer-sheets-sync-v2';
  const fileType = 'application/vnd.google-apps.spreadsheet';
  const marker = 'speedometer-sync-v2';
  let client, token, expires = 0, pending, busy = false;
  const tripFields = ['meters', 'seconds', 'statsMeters', 'statsSeconds', 'movingSeconds', 'topSpeed', 'highestElevation'];
  const settings = ['mode', 'odoMeters', 'tripMeters', 'activeTrip', 'accelerationMin', 'accelerationMax',
    'distanceFactor', 'speedOffset', 'speedPercent', 'speedCalibrationMode', 'scaleMode', 'theme', 'brightness', 'headingSize', 'headingHeight', 'speedSize', 'speedHeight', 'ledColor', 'dayLedColor', 'cameraTransparency', 'cameraBackgroundTransparency',
    'distanceUnit', 'showDecimal', 'guidedTutorialSeen', 'floatingLayout', 'floatingSize', 'floatingOpacity',
    'floatingHeading', 'clockFormat', 'timeEtaPlacement', 'weatherEffects', 'weatherSounds', 'weatherFlash', 'digitalHeading', 'keepScreenAwake', 'placeNamesEnabled', 'vehicleId', 'vehicleName'];

  function projectTrip(trip) {
    return Object.fromEntries(tripFields.filter(key => Number.isFinite(trip?.[key])).map(key => [key, trip[key]]));
  }

  function projectState(value) {
    if (!value || !Number.isFinite(value.odoMeters) || value.odoMeters < 0 || !value.trips) {
      throw Error('The backup does not contain valid Speedometer data.');
    }
    const picked = Object.fromEntries(settings.filter(key =>
      ['string', 'number', 'boolean'].includes(typeof value[key])
    ).map(key => [key, value[key]]));
    picked.topSpeeds = Object.fromEntries(['vehicle', 'walking'].filter(key =>
      Number.isFinite(value.topSpeeds?.[key])
    ).map(key => [key, value.topSpeeds[key]]));
    picked.trips = Object.fromEntries(['A', 'B', 'C', 'D'].map(key => [key, projectTrip(value.trips[key])]));
    picked.tripHistory = (Array.isArray(value.tripHistory) ? value.tripHistory : [])
      .filter(trip => trip && ['A', 'B', 'C', 'D'].includes(trip.key) &&
        Number.isFinite(trip.savedAt) && Number.isFinite(trip.meters))
      .slice(0, 500).map(trip => ({ ...projectTrip(trip), key: trip.key, savedAt: trip.savedAt }));
    if (Array.isArray(value.otherVehicles)) {
      picked.otherVehicles = value.otherVehicles.filter(vehicle => vehicle?.readings?.trips &&
        typeof vehicle.name === 'string' && vehicle.name.length <= 40 &&
        Number.isFinite(vehicle.readings.odoMeters) && vehicle.readings.odoMeters >= 0)
        .map(vehicle => ({ name: vehicle.name, readings: projectState({ ...vehicle.readings, otherVehicles: undefined }) }));
    }
    return picked;
  }

  if (!endpoint && (!clientId || !clientId.endsWith('.apps.googleusercontent.com'))) {
    status.textContent = 'Google sign-in is awaiting app setup.';
    backup.disabled = restore.disabled = true;
    return;
  }

  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onload = () => {
    client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      callback(response) {
        if (!pending) return;
        const request = pending;
        pending = null;
        if (response.error || !response.access_token ||
            !window.google.accounts.oauth2.hasGrantedAllScopes(response, scope)) {
          request.reject(Error('Google sign-in did not grant backup access.'));
          return;
        }
        token = response.access_token;
        expires = Date.now() + Number(response.expires_in) * 1000;
        request.resolve();
      },
      error_callback() {
        pending?.reject(Error('Google sign-in was closed or blocked. Try again from this browser.'));
        pending = null;
      }
    });
    backup.disabled = false;
    status.textContent = 'Connect Google Sheets to start syncing.';
  };
  script.onerror = () => { status.textContent = 'Could not load Google sign-in. Check your connection.'; };
  if (endpoint) {
    ownerFields.hidden = false;
    backup.textContent = 'Link this browser';
    backup.disabled = false;
    status.textContent = 'Enter your private sync code once to link this browser.';
  } else {
    document.head.append(script);
  }

  function authorize() {
    if (token && Date.now() < expires - 30000) return Promise.resolve();
    return new Promise((resolve, reject) => {
      pending = {resolve, reject};
      try { client.requestAccessToken({prompt:'select_account'}); }
      catch { pending = null; reject(Error('Could not open Google sign-in.')); }
    });
  }

  async function request(url, method = 'GET', body) {
    const headers = { Authorization: 'Bearer ' + token };
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
    if (response.status === 401) {
      token = null;
      throw Error('Your Google session expired. Tap the button to sign in again.');
    }
    if (!response.ok) throw Error('Google returned an error (' + response.status + '). Check access and try again.');
    return response.json();
  }

  async function findSheet() {
    const params = new URLSearchParams({
      q: "trashed = false and mimeType = '" + fileType + "' and appProperties has { key='speedometer' and value='" + marker + "' }",
      fields: 'files(id,name)',
      orderBy: 'modifiedTime desc',
      pageSize: '1'
    });
    const result = await request('https://www.googleapis.com/drive/v3/files?' + params);
    return result.files?.[0];
  }

  function valuesUrl(id, range) {
    return 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(id) +
      '/values/' + encodeURIComponent(range);
  }

  let sheet, baseline, conflict, timer;
  const useLocal = document.getElementById('sheetsUseLocal');
  const useCloud = document.getElementById('sheetsUseCloud');
  const snapshot = () => JSON.stringify(projectState(window.speedometerBackupState()));

  const startup = snapshot();
  const matchesPrior = (local, prior) => {
    const settingsNow = JSON.parse(local);
    return Object.entries(JSON.parse(prior))
      .every(([key, value]) => JSON.stringify(settingsNow[key]) === JSON.stringify(value));
  };

  async function ownerRequest(action, payload = {}) {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ action, code: ownerCode, ...payload }),
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw Error('Sheets bridge returned an error (' + response.status + ').');
    const result = await response.json();
    if (result.error) {
      const error = Error(result.error);
      error.code = result.code;
      throw error;
    }
    return result;
  }

  function remember(revision, data, upgrade = false) {
    baseline = { id: sheet.id, revision, data, upgrade };
    try { localStorage.setItem(stateKey, JSON.stringify(baseline)); } catch {}
  }

  function showConflict(remote) {
    conflict = remote;
    useLocal.hidden = useCloud.hidden = !remote;
    if (remote) status.textContent = 'The sheet and device differ. Choose a version. Earlier versions stay in the sheet.';
  }

  async function latest() {
    if (ownerCode) {
      const result = await ownerRequest('latest');
      if (!result.sheetId) throw Error('Sheets bridge did not return its sheet.');
      if (sheet.id !== result.sheetId) {
        sheet.id = result.sheetId;
        const saved = readLocal(stateKey);
        baseline = saved?.id === sheet.id ? saved : null;
      }
      const remote = result.latest;
      if (remote) remote.data = JSON.stringify(projectState(JSON.parse(remote.data)));
      return remote;
    }
    const rows = (await request(valuesUrl(sheet.id, 'A:C'))).values || [];
    if (!rows.length) return null;
    const [revision, parent, count] = rows.at(-1);
    if (!revision || !Number.isInteger(Number(count)) || count < 1 || count > 20) {
      throw Error('The latest sheet entry is not a valid Speedometer snapshot.');
    }
    const row = rows.length;
    const values = (await request(valuesUrl(sheet.id, 'D' + row + ':W' + row))).values?.[0];
    if (!values || values.length < count) throw Error('The latest sheet entry is incomplete.');
    return { revision, parent, previous: rows.at(-2)?.[0], data: JSON.stringify(projectState(JSON.parse(values.slice(0, count).join('')))) };
  }

  async function append(data, parent = '-') {
    if (ownerCode) {
      const { revision } = await ownerRequest('append', { data, parent });
      remember(revision, data);
      return;
    }
    const chars = Array.from(data);
    const parts = [];
    for (let i = 0; i < chars.length; i += 15000) parts.push(chars.slice(i, i + 15000).join(''));
    if (parts.length > 20) throw Error('This snapshot is too large to sync.');
    const revision = crypto.randomUUID();
    await request(valuesUrl(sheet.id, 'A:W') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
      'POST', { values: [[revision, parent, parts.length, ...parts]] });
    remember(revision, data);
  }

  function beginSync() {
    backup.hidden = true;
    restore.hidden = false;
    ownerFields.hidden = true;
    clearInterval(timer);
    timer = setInterval(sync, 20000);
  }

  function disconnect(message, forget = false) {
    if (forget) {
      try { localStorage.removeItem(ownerLinkKey); } catch {}
    }
    ownerCode = '';
    ownerLinkSaved = false;
    ownerFields.hidden = !endpoint;
    clearInterval(timer);
    timer = sheet = token = baseline = null;
    showConflict(null);
    backup.hidden = false;
    restore.hidden = true;
    status.textContent = message;
  }

  async function sync() {
    if (busy || conflict || !sheet) return;
    if (!ownerCode && (!token || Date.now() >= expires - 30000)) {
      disconnect('Google session expired. Reconnect to resume syncing.');
      return;
    }
    busy = true;
    try {
      const remote = await latest();
      const local = snapshot();
      if (!remote) await append(local);
      else if (remote.data === local) remember(remote.revision, local);
      else if (remote.revision === baseline?.revision) {
        if (local !== baseline.data || baseline.upgrade) await append(local, remote.revision);
      } else {
        const cleanBrowser = !window.speedometerHadLocalState && local === startup;
        const compatible = matchesPrior(local, remote.data);
        const noLocalEdits = baseline && matchesPrior(local, baseline.data);
        const historyConsistent = !remote.previous || remote.parent === remote.previous;
        if (!cleanBrowser && !compatible && !(noLocalEdits && historyConsistent)) {
          showConflict(remote);
          return;
        }
        if (!window.speedometerApplySync(JSON.parse(remote.data))) {
          status.textContent = 'Sheet changes will apply when GPS and Demo are stopped.';
          return;
        }
        const restored = snapshot();
        remember(remote.revision, restored, !cleanBrowser && compatible && restored !== remote.data);
      }
      status.textContent = ownerCode && !ownerLinkSaved
        ? 'Connected for this visit. Your browser blocked saving the link.'
        : 'Connected · Last checked ' + new Date().toLocaleTimeString();
    } catch (error) {
      if (error.code === 'UNAUTHORIZED') disconnect(error.message, true);
      else if (!token && !ownerCode) disconnect(error.message);
      else status.textContent = 'Sync paused. ' + error.message + ' Local data is kept.';
    } finally { busy = false; }
  }

  backup.addEventListener('click', async () => {
    if (busy || (!client && !endpoint)) return;
    if (endpoint) {
      const code = ownerCodeInput.value.trim();
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(code)) {
        status.textContent = 'Enter your private sync code.';
        return;
      }
      busy = backup.disabled = true;
      ownerCode = code;
      sheet = {};
      status.textContent = 'Linking this browser…';
      try {
        await latest();
        try {
          localStorage.setItem(ownerLinkKey, JSON.stringify({ endpoint, code }));
          ownerLinkSaved = readLocal(ownerLinkKey)?.code === code;
        } catch {}
        ownerCodeInput.value = '';
        beginSync();
      } catch (error) {
        disconnect(error.message);
      } finally {
        busy = backup.disabled = false;
      }
      await sync();
      return;
    }
    busy = backup.disabled = true;
    try {
      status.textContent = 'Connecting to Google…';
      await authorize();
      sheet = await findSheet();
      if (!sheet) sheet = await request('https://www.googleapis.com/drive/v3/files?fields=id,name', 'POST', {
        name: 'Speedometer Sync', mimeType: fileType, appProperties: {speedometer: marker}
      });
      const saved = readLocal(stateKey);
      baseline = saved?.id === sheet.id ? saved : null;
      beginSync();
    } catch (error) { disconnect(error.message); }
    finally { busy = backup.disabled = false; }
    await sync();
  });
  restore.addEventListener('click', () => {
    if (!busy) disconnect('Disconnected. Your data stays on this device.', true);
  });
  async function resolve(preferLocal) {
    if (busy || !conflict) return;
    if (!window.speedometerCanApplySync()) {
      status.textContent = 'Stop GPS or Demo before resolving the conflict.';
      return;
    }
    busy = true;
    try {
      const remote = await latest();
      if (!remote || remote.revision !== conflict.revision) {
        showConflict(remote);
        status.textContent = 'The sheet changed again. Review the choices before continuing.';
        return;
      }
      if (preferLocal) await append(snapshot(), remote.revision);
      else if (window.speedometerApplySync(JSON.parse(remote.data))) remember(remote.revision, snapshot());
      else return;
      showConflict(null);
      status.textContent = 'Sync conflict resolved.';
    } catch (error) { status.textContent = error.message; }
    finally { busy = false; }
  }
  useLocal.addEventListener('click', () => resolve(true));
  useCloud.addEventListener('click', () => resolve(false));
  window.addEventListener('online', sync);
  window.addEventListener('focus', sync);
  const ownerLink = readLocal(ownerLinkKey);
  if (endpoint && ownerLink?.endpoint === endpoint && /^[A-Za-z0-9_-]{32,128}$/.test(ownerLink.code)) {
    ownerCode = ownerLink.code;
    ownerLinkSaved = true;
    sheet = {};
    beginSync();
    status.textContent = 'Restoring saved dashboard…';
    sync();
  }
})();
