function doPost(event) {
  const reply = value => ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
  const properties = PropertiesService.getScriptProperties();
  const sheetId = properties.getProperty('SPEEDOMETER_SYNC_SHEET_ID');
  const code = properties.getProperty('SPEEDOMETER_SYNC_CODE');
  let input;
  try {
    const raw = event.postData.contents;
    if (raw.length > 410000) return reply({ error: 'Snapshot is too large.' });
    input = JSON.parse(raw);
  } catch {
    return reply({ error: 'Invalid sync request.' });
  }
  if (!sheetId || !code || !/^[A-Za-z0-9_-]{32,128}$/.test(code)) {
    return reply({ error: 'Sheets bridge is not configured.' });
  }
  if (!input || input.code !== code) return reply({ code: 'UNAUTHORIZED', error: 'Invalid sync access code.' });
  if (!['latest', 'append'].includes(input.action)) return reply({ error: 'Invalid sync action.' });
  const lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(3000)) return reply({ error: 'Sync is busy. Try again shortly.' });
    const tab = SpreadsheetApp.openById(sheetId).getSheets()[0];
    const row = tab.getLastRow();
    const latest = row ? readSpeedometerRevision(tab, row) : null;
    if (input.action === 'latest') return reply({ sheetId, latest });

    if (typeof input.data !== 'string' || input.data.length > 300000) return reply({ error: 'Invalid snapshot.' });
    const snapshot = JSON.parse(input.data);
    if (!snapshot || !Number.isFinite(snapshot.odoMeters) || snapshot.odoMeters < 0 ||
        !snapshot.trips || !['A', 'B', 'C', 'D'].every(key => snapshot.trips[key])) {
      return reply({ error: 'Invalid snapshot.' });
    }
    if (input.parent !== (latest?.revision || '-')) {
      return reply({ code: 'CONFLICT', error: 'The sheet changed. Rechecking before sending local settings.' });
    }
    const chunks = input.data.match(/[\s\S]{1,15000}/gu) || [];
    if (chunks.length > 20) return reply({ error: 'Snapshot is too large.' });
    const revision = Utilities.getUuid();
    const values = [revision, input.parent, String(chunks.length), ...chunks];
    if (tab.getMaxRows() <= row) tab.insertRowsAfter(row, 50);
    if (tab.getMaxColumns() < values.length) tab.insertColumnsAfter(tab.getMaxColumns(), values.length - tab.getMaxColumns());
    const literals = values.map(value => SpreadsheetApp.newRichTextValue().setText(value).build());
    tab.getRange(row + 1, 1, 1, literals.length).setRichTextValues([literals]);
    SpreadsheetApp.flush();
    return reply({ revision });
  } catch {
    return reply({ error: 'Could not read or save the Speedometer sheet.' });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function readSpeedometerRevision(tab, row) {
  const [revision, parent, count, ...chunks] = tab.getRange(row, 1, 1, Math.min(tab.getMaxColumns(), 23)).getValues()[0];
  const size = Number(count);
  if (typeof revision !== 'string' || !revision || !Number.isInteger(size) || size < 1 || size > 20 ||
      chunks.length < size || chunks.slice(0, size).some(value => typeof value !== 'string' || !value)) {
    throw new Error('Invalid Speedometer revision');
  }
  const data = chunks.slice(0, size).join('');
  JSON.parse(data);
  const previous = row > 1 ? tab.getRange(row - 1, 1).getValue() : null;
  return { revision, parent, previous, data };
}
