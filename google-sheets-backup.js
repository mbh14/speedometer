(() => {
  const panel = document.getElementById('sheetsBackup');
  if (!panel || window.ReactNativeWebView) return;
  panel.hidden = false;
  const status = document.getElementById('sheetsStatus');
  const backup = document.getElementById('sheetsSave');
  const restore = document.getElementById('sheetsRestore');
  const clientId = document.querySelector('meta[name="speedometer-google-client-id"]')?.content;
  const scope = 'https://www.googleapis.com/auth/drive.file';
  const stateKey = 'speedometer-sheets-sync-v2';
  const fileType = 'application/vnd.google-apps.spreadsheet';
  const marker = 'speedometer-sync-v2';
  let client, token, expires = 0, pending, busy = false;
  const tripFields = ['meters', 'seconds', 'statsMeters', 'statsSeconds', 'movingSeconds', 'topSpeed', 'highestElevation'];
  const settings = ['mode', 'odoMeters', 'tripMeters', 'activeTrip', 'accelerationMin', 'accelerationMax',
    'distanceFactor', 'speedOffset', 'speedPercent', 'speedCalibrationMode', 'scaleMode', 'theme', 'brightness', 'headingSize', 'headingHeight', 'speedSize', 'speedHeight', 'ledColor', 'dayLedColor', 'cameraTransparency', 'cameraBackgroundTransparency',
    'distanceUnit', 'showDecimal'];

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
    return picked;
  }

  if (!clientId || !clientId.endsWith('.apps.googleusercontent.com')) {
    status.textContent = 'Google sign-in is awaiting app setup.';
    backup.disabled = restore.disabled = true;
    return;
  }

  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onload = () => {
    client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      callback(response) {
        if (!pending) return;
        const request = pending;
        pending = null;
        if (response.error || !response.access_token ||
            !google.accounts.oauth2.hasGrantedAllScopes(response, scope)) {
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
  document.head.append(script);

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

  function remember(revision, data) {
    baseline = { id: sheet.id, revision, data };
    try { localStorage.setItem(stateKey, JSON.stringify(baseline)); } catch {}
  }

  function showConflict(remote) {
    conflict = remote;
    useLocal.hidden = useCloud.hidden = !remote;
    if (remote) status.textContent = 'The sheet and device differ. Choose a version. Earlier versions stay in the sheet.';
  }

  async function latest() {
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
    const chars = Array.from(data);
    const parts = [];
    for (let i = 0; i < chars.length; i += 15000) parts.push(chars.slice(i, i + 15000).join(''));
    if (parts.length > 20) throw Error('This snapshot is too large to sync.');
    const revision = crypto.randomUUID();
    await request(valuesUrl(sheet.id, 'A:W') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
      'POST', { values: [[revision, parent, parts.length, ...parts]] });
    remember(revision, data);
  }

  function disconnect(message) {
    clearInterval(timer);
    timer = sheet = token = baseline = null;
    showConflict(null);
    backup.hidden = false;
    restore.hidden = true;
    status.textContent = message;
  }

  async function sync() {
    if (busy || conflict || !sheet) return;
    if (!token || Date.now() >= expires - 30000) {
      disconnect('Google session expired. Reconnect to resume syncing.');
      return;
    }
    busy = true;
    try {
      const remote = await latest();
      const local = snapshot();
      if (!remote) await append(local);
      else if (remote.data === local) remember(remote.revision, local);
      else if (!baseline || (remote.revision !== baseline.revision &&
          (local !== baseline.data || (remote.previous && remote.parent !== remote.previous)))) {
        showConflict(remote);
        return;
      } else if (remote.revision !== baseline.revision) {
        if (!window.speedometerApplySync(JSON.parse(remote.data))) {
          status.textContent = 'Sheet changes will apply when GPS and Demo are stopped.';
          return;
        }
        remember(remote.revision, snapshot());
      } else if (local !== baseline.data) await append(local, remote.revision);
      status.textContent = 'Connected · Last checked ' + new Date().toLocaleTimeString();
    } catch (error) {
      if (!token) disconnect(error.message);
      else status.textContent = 'Sync paused. ' + error.message + ' Local data is kept.';
    } finally { busy = false; }
  }

  backup.addEventListener('click', async () => {
    if (busy || !client) return;
    busy = backup.disabled = true;
    try {
      status.textContent = 'Connecting to Google…';
      await authorize();
      sheet = await findSheet();
      if (!sheet) sheet = await request('https://www.googleapis.com/drive/v3/files?fields=id,name', 'POST', {
        name: 'Speedometer Sync', mimeType: fileType, appProperties: {speedometer: marker}
      });
      const saved = JSON.parse(localStorage.getItem(stateKey) || 'null');
      baseline = saved?.id === sheet.id ? saved : null;
      backup.hidden = true;
      restore.hidden = false;
      timer = setInterval(sync, 20000);
    } catch (error) { disconnect(error.message); }
    finally { busy = backup.disabled = false; }
    await sync();
  });
  restore.addEventListener('click', () => {
    if (!busy) disconnect('Disconnected. Your data stays on this device.');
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
})();
