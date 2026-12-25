const { Buffer } = require('node:buffer');
const { createServer } = require('node:http');

const key = process.env.GOOGLE_ROUTES_API_KEY;
const origins = new Set((process.env.SPEEDOMETER_ROUTE_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean));
if (!key || !origins.size) throw new Error('Set GOOGLE_ROUTES_API_KEY and SPEEDOMETER_ROUTE_ORIGINS');

const requestTimes = [];
const requestsPerMinute = 30;

function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  if (request.url !== '/eta') return send(response, 404, { error: 'Not found' });
  const origin = request.headers.origin;
  if (!origins.has(origin)) return send(response, 403, { error: 'Origin not allowed' });
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600'
    });
    return response.end();
  }
  if (request.method !== 'POST') return send(response, 405, { error: 'Use POST' });

  let input;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 2048) {
        response.setHeader('Connection', 'close');
        return send(response, 413, { error: 'Request too large' });
      }
      chunks.push(chunk);
    }
    input = JSON.parse(Buffer.concat(chunks));
  } catch {
    return send(response, 400, { error: 'Invalid request' });
  }
  const { latitude, longitude, destination } = input || {};
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      typeof destination !== 'string' || !destination.trim() || destination.length > 200) {
    return send(response, 400, { error: 'Invalid location or destination' });
  }

  const now = Date.now();
  while (requestTimes.length && now - requestTimes[0] >= 60000) requestTimes.shift();
  if (requestTimes.length >= requestsPerMinute) return send(response, 429, { error: 'Too many route lookups' });
  requestTimes.push(now);

  const coordinates = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(destination.trim());
  const waypoint = coordinates ? {
    location: { latLng: { latitude: Number(coordinates[1]), longitude: Number(coordinates[2]) } }
  } : { address: destination.trim() };
  if (coordinates && (Math.abs(waypoint.location.latLng.latitude) > 90 ||
      Math.abs(waypoint.location.latLng.longitude) > 180)) {
    return send(response, 400, { error: 'Invalid destination coordinates' });
  }
  try {
    const result = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters'
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude, longitude } } },
        destination: waypoint,
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE'
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!result.ok) return send(response, 502, { error: 'Google Maps ETA unavailable' });
    const route = (await result.json()).routes?.[0];
    if (!route) return send(response, 404, { error: 'No route found' });
    const duration = /^(\d+(?:\.\d+)?)s$/.exec(route.duration);
    const distanceMeters = route.distanceMeters ?? 0;
    if (!duration || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
      return send(response, 502, { error: 'Invalid route result' });
    }
    return send(response, 200, { durationSeconds: Number(duration[1]), distanceMeters });
  } catch {
    return send(response, 502, { error: 'Google Maps ETA unavailable' });
  }
});

server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1');
