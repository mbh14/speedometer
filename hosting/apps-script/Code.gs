function doPost(event) {
  var properties = PropertiesService.getScriptProperties();
  var key = properties.getProperty('GOOGLE_ROUTES_API_KEY');
  var token = properties.getProperty('SPEEDOMETER_ETA_TOKEN');
  if (!key || !token) return etaJson({ error: 'ETA server is not configured' });

  var input;
  try {
    var body = event.postData.contents;
    if (body.length > 2048) return etaJson({ error: 'Request too large' });
    input = JSON.parse(body);
  } catch (error) {
    return etaJson({ error: 'Invalid request' });
  }
  if (!input || input.token !== token) return etaJson({ code: 'UNAUTHORIZED', error: 'Unauthorized' });
  if (!validCoordinates(input.latitude, input.longitude) || typeof input.destination !== 'string' ||
      !input.destination.trim() || input.destination.length > 200) {
    return etaJson({ error: 'Invalid route input' });
  }

  var coordinates = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(input.destination.trim());
  var destination = { address: input.destination.trim() };
  if (coordinates) {
    var latitude = Number(coordinates[1]);
    var longitude = Number(coordinates[2]);
    if (!validCoordinates(latitude, longitude)) return etaJson({ error: 'Invalid destination' });
    destination = { location: { latLng: { latitude: latitude, longitude: longitude } } };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1500)) return etaJson({ error: 'ETA server busy' });
  try {
    var minute = String(Math.floor(Date.now() / 60000));
    var prior = (properties.getProperty('ETA_RATE') || '').split(':');
    var count = prior[0] === minute ? Number(prior[1]) : 0;
    if (count >= 12) return etaJson({ error: 'ETA rate limit reached' });
    properties.setProperty('ETA_RATE', minute + ':' + (count + 1));
  } finally {
    lock.releaseLock();
  }

  try {
    var response = UrlFetchApp.fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters' },
      payload: JSON.stringify({
        origin: { location: { latLng: { latitude: input.latitude, longitude: input.longitude } } },
        destination: destination,
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE'
      }),
      muteHttpExceptions: true
    });
    if (response.getResponseCode() !== 200) return etaJson({ error: 'Google Routes unavailable' });
    var routes = JSON.parse(response.getContentText()).routes;
    var route = routes && routes[0];
    var duration = route && /^(\d+(?:\.\d+)?)s$/.exec(route.duration);
    if (!duration || !Number.isFinite(route.distanceMeters || 0)) return etaJson({ error: 'No route found' });
    return etaJson({ durationSeconds: Number(duration[1]), distanceMeters: route.distanceMeters || 0 });
  } catch (error) {
    return etaJson({ error: 'ETA unavailable' });
  }
}

function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

function etaJson(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
