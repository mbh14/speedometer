(() => {
  const database = new Promise((resolve, reject) => {
    const request = indexedDB.open('speedometer-recordings', 1);
    request.onupgradeneeded = () => {
      for (const name of ['routes','points','videos','chunks']) request.result.createObjectStore(name);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  database.catch(() => {});
  async function storage(name, method, ...args) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(name, method === 'put' || method === 'delete' ? 'readwrite' : 'readonly');
      const io = tx.objectStore(name)[method](...args);
      tx.oncomplete = () => resolve(io.result);
      tx.onabort = () => reject(tx.error || io.error || new Error('Local storage unavailable.'));
      tx.onerror = () => reject(tx.error || io.error || new Error('Local storage unavailable.'));
    });
  }
  const forId = id => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
  const coordinateDistance = (a, b) => {
    const radians = Math.PI / 180;
    const dLat = (b[0] - a[0]) * radians;
    const dLon = (b[1] - a[1]) * radians;
    const half = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * radians) * Math.cos(b[0] * radians) * Math.sin(dLon / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(Math.min(1, half)));
  };
  const validName = /^Speedometer-\d{13}-[a-f0-9]{8}\.(webm|mp4)$/;
  const chunkSize = 96 * 1024;
  let recordingRoute = null;
  let routeError = '';
  let recordingVideo = null;

  async function shareFile(file) {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: file.name });
    } else {
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }
  async function route(action, vehicle, id) {
    if (action === 'status') return { active: Boolean(recordingRoute), error: routeError };
    if (action === 'start') {
      if (recordingRoute) return { active: true };
      if (!navigator.geolocation) throw Error('GPS is unavailable in this browser.');
      const entry = { id: crypto.randomUUID(), vehicle, started: Date.now() };
      const current = { entry, count: 0, gap: true, queue: Promise.resolve() };
      recordingRoute = current;
      routeError = '';
      try {
        await storage('routes','put',entry,entry.id);
        current.watch = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
          if (recordingRoute !== current || document.hidden) return;
          if (!Number.isFinite(coords.accuracy) || coords.accuracy > 35 || Date.now() - timestamp > 15000 ||
              (current.lastFix && timestamp <= current.lastFix)) return;
          const segment = current.gap || timestamp - current.lastFix > 20000;
          current.lastFix = timestamp;
          const point = [coords.latitude, coords.longitude, timestamp, segment];
          if (!segment && current.previous && coordinateDistance(current.previous, point) < 5) return;
          current.previous = point;
          current.gap = false;
          const index = current.count++;
          current.queue = current.queue.then(() => storage('points','put',point,[entry.id,index])).catch(() => {
            navigator.geolocation.clearWatch(current.watch);
            if (recordingRoute === current) recordingRoute = null;
            routeError = 'Could not save route points.';
          });
          routeError = '';
        }, error => {
          if (recordingRoute !== current) return;
          current.gap = true;
          if (error.code === 1) {
            navigator.geolocation.clearWatch(current.watch);
            recordingRoute = null;
            routeError = 'Allow location access to record a route.';
          }
        }, { enableHighAccuracy:true, maximumAge:0, timeout:15000 });
        return { active: true };
      } catch (error) {
        recordingRoute = null;
        throw error;
      }
    }
    if (action === 'stop') {
      if (!recordingRoute) return;
      const current = recordingRoute;
      navigator.geolocation.clearWatch(current.watch);
      await current.queue;
      if (recordingRoute === current) recordingRoute = null;
      return;
    }
    if (action === 'list') {
      const all = await storage('routes','getAll');
      return all.filter(entry => entry.vehicle === vehicle && entry.id !== recordingRoute?.entry.id)
        .sort((a,b) => b.started - a.started);
    }
    if (action === 'mapCredit') {
      window.open('https://www.openstreetmap.org/copyright','_blank','noopener,noreferrer');
      return;
    }
    const saved = await storage('routes','get',id);
    if (!saved || saved.vehicle !== vehicle || recordingRoute?.entry.id === id) throw Error('Route is unavailable.');
    const points = await storage('points','getAll',forId(id));
    if (action === 'track') return points;
    if (action === 'share') {
      if (!points.length) throw Error('This route has no GPS points to share.');
      const segments = points.map(([lat, lon, time, segment], index) =>
        (index && segment ? '</trkseg><trkseg>' : '') + '<trkpt lat="' + lat.toFixed(8) + '" lon="' + lon.toFixed(8) +
        '"><time>' + new Date(time).toISOString() + '</time></trkpt>');
      const body = '<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Speedometer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Speedometer route</name><trkseg>' +
        segments.join('') + '</trkseg></trk></gpx>';
      return shareFile(new File([body], 'Speedometer-route-' + saved.started + '.gpx', { type:'application/gpx+xml' }));
    }
  }

  async function video(action, data) {
    const { name, offset } = data;
    if (action === 'list') return (await storage('videos','getAll')).sort((a,b)=>b.started-a.started);
    if (!validName.test(name)) throw Error('Invalid video name.');
    if (action === 'begin') {
      if (recordingVideo) throw Error('A video is already recording.');
      recordingVideo = { name, offset:0 };
      return;
    }
    if (action === 'append') {
      if (recordingVideo?.name !== name || recordingVideo.offset !== offset ||
          !data.bytes.length || data.bytes.length > chunkSize) throw Error('A video segment arrived out of order.');
      await storage('chunks','put',Uint8Array.from(data.bytes),[name,offset]);
      recordingVideo.offset += data.bytes.length;
      return;
    }
    if (action === 'abort') {
      if (recordingVideo?.name === name) {
        recordingVideo = null;
        await storage('chunks','delete',forId(name));
      }
      return;
    }
    if (action === 'finish') {
      if (recordingVideo?.name !== name || !data.size || recordingVideo.offset !== data.size) throw Error('Incomplete video.');
      await storage('videos','put',{ name, started:Number(name.split('-')[1]), size:data.size, format:name.split('.').at(-1) },name);
      recordingVideo = null;
      return;
    }
    const saved = await storage('videos','get',name);
    if (!saved) throw Error('Video is unavailable.');
    if (action === 'read') return Array.from(await storage('chunks','get',[name,offset]) || []);
    if (action === 'share') {
      const parts = await storage('chunks','getAll',forId(name));
      return shareFile(new File(parts,name,{type:'video/'+saved.format}));
    }
  }

  document.addEventListener('visibilitychange', () => { if (recordingRoute && document.hidden) recordingRoute.gap = true; });
  // A local, ODbL-licensed index of named Pakistani settlements. Fetching
  // the same static files for every user avoids disclosing GPS to a new API.
  const pkRadii = [1800, 1500, 1500, 650, 750, 400, 400];
  let pkIndexPromise = null;
  let pkFailedAt = -Infinity;
  const pkCell = (lat,lon) => Math.floor(lat * 20) + ',' + Math.floor(lon * 20);
  const withPlaceDeadline = async (run, ms) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    try {
      return await Promise.race([
        run(controller ? {signal:controller.signal} : {}),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(Error('Place-name lookup timed out.'));
            controller?.abort();
          },ms);
        })
      ]);
    } finally { clearTimeout(timer); }
  };
  function pakistanIndex() {
    if (pkIndexPromise) return pkIndexPromise;
    if (Date.now() - pkFailedAt < 60000) return Promise.resolve(null);
    pkIndexPromise = withPlaceDeadline(async options => {
      const parts = await Promise.all(Array.from({length:6},(_,i) =>
        fetch('./place-data/pk-' + (i + 1) + '.json',{...options,credentials:'omit'})
          .then(response => { if (!response.ok) throw Error('Local place index unavailable.'); return response.json(); })));
      const cells = new Map();
      for (const part of parts) {
        if (!Array.isArray(part.places) || !Array.isArray(part.districts)) throw Error('Invalid place index.');
        for (const [latE5,lonE5,name,kind,districtId] of part.places) {
          const lat = latE5 / 100000, lon = lonE5 / 100000;
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || typeof name !== 'string' || !pkRadii[kind]) continue;
          const key = pkCell(lat,lon);
          if (!cells.has(key)) cells.set(key,[]);
          cells.get(key).push({lat,lon,name,kind,district:part.districts[districtId] || ''});
        }
      }
      return cells;
    },12000).catch(() => {
      pkFailedAt = Date.now();
      pkIndexPromise = null;
      return null;
    });
    return pkIndexPromise;
  }
  async function nearbyPakistanPlace({latitude,longitude}) {
    if (latitude < 23.5 || latitude > 37.5 || longitude < 60 || longitude > 79) return null;
    const cells = await pakistanIndex();
    if (!cells) return null;
    const a = Math.floor(latitude * 20), b = Math.floor(longitude * 20);
    let nearest = null, nearestDistance = Infinity;
    for (let y = a - 1; y <= a + 1; y++) {
      for (let x = b - 1; x <= b + 1; x++) {
        for (const candidate of cells.get(y + ',' + x) || []) {
          const distance = coordinateDistance([latitude,longitude],[candidate.lat,candidate.lon]);
          if (distance <= pkRadii[candidate.kind] && distance < nearestDistance) {
            nearest = candidate; nearestDistance = distance;
          }
        }
      }
    }
    return nearest;
  }
  const names = values => [...new Set(values.filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim()))].slice(0,2).join(', ').slice(0,160);
  const placeRows = data => [
    ...(Array.isArray(data?.localityInfo?.administrative) ? data.localityInfo.administrative : []),
    ...(Array.isArray(data?.localityInfo?.informative) ? data.localityInfo.informative : [])
  ];
  const cleanDistrict = name => typeof name === 'string' ? name.replace(/\s+District$/i,'').trim() : '';
  function districtFor(data) {
    const rows = placeRows(data);
    const row = rows.find(item => typeof item?.name === 'string' && /\bDistrict$/i.test(item.name))
      || rows.find(item => item?.adminLevel === 6 && typeof item.name === 'string');
    return cleanDistrict(row?.name);
  }
  function broadPlace(data) {
    if (!data) return '';
    // Prefer explicitly classified local settlements, not administrative or
    // informational entries such as time zones or statistical regions.
    const rows = placeRows(data).filter(row => typeof row?.name === 'string' &&
      /^(village|hamlet|suburb|neighbou?rhood|quarter|locality)$/i.test(String(row.description || '').trim()));
    const local = rows.sort((a,b) => Number(b.order || 0) - Number(a.order || 0))[0]?.name;
    const primary = local || data.locality || data.city;
    return names([primary, data.countryCode === 'PK' ? districtFor(data) : '',data.city,
      data.principalSubdivision,data.countryName]);
  }
  async function requestBroadPlace({latitude,longitude}) {
    const query = new URLSearchParams({ latitude, longitude, localityLanguage:'en' });
    return withPlaceDeadline(async options => {
      const result = await fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?' + query, {
        ...options, credentials:'omit', referrerPolicy:'no-referrer'
      });
      if (!result.ok) throw Error('Place-name service returned HTTP ' + result.status + '.');
      return result.json();
    },10000);
  }
  const place = async ({latitude,longitude}) => {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return '';
    const fix = {latitude,longitude};
    const [local,remote] = await Promise.all([
      nearbyPakistanPlace(fix),
      requestBroadPlace(fix).then(data => ({data}),error => ({error}))
    ]);
    const data = remote.data;
    // A point is not a boundary: present it explicitly as a nearby mapped
    // locality, and avoid applying Pakistani names across the national border.
    if (local && (data?.countryCode === 'PK' || (!data?.countryCode && local.district))) {
      return {label:names([local.name,districtFor(data),local.district,data?.city,data?.principalSubdivision]),
        approximate:true};
    }
    if (remote.error) throw remote.error;
    return broadPlace(data);
  };
  const relay = document.querySelector('meta[name="speedometer-live-relay"]')?.content;
  async function share(payload) {
    try {
      const response = await fetch(relay, { method:'POST', headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify(payload), signal:AbortSignal.timeout(4500) });
      const result = await response.json();
      return { status: result.status || response.status, ...result };
    } catch { return { status:0, error:'Sharing connection unavailable.' }; }
  }
  function cameraSession(session, video, status) {
    let peer;
    let stream;
    let started = false;
    let timer;
    const sender = session.role === 'sender';
    const credentials = { code: session.code, token: session.token };
    const signal = async (action, data = {}) => {
      const result = await share({ ...credentials, action, ...data });
      if (result.status !== 200) throw Error(result.error || 'Camera sharing is unavailable.');
      return result;
    };
    const stop = () => {
      clearTimeout(timer);
      peer?.close();
      peer = null;
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
      video.srcObject = null;
      video.hidden = true;
      if (sender && started) share({ ...credentials, action:'videoStop' });
      started = false;
    };
    const fail = error => {
      stop();
      status.textContent = error.message;
    };
    const negotiate = async (active, type) => {
      await active.setLocalDescription(type === 'offer' ? await active.createOffer() : await active.createAnswer());
      if (active.iceGatheringState !== 'complete') {
        await new Promise(resolve => {
          const check = () => {
            if (active.iceGatheringState === 'complete') finish();
          };
          const finish = () => {
            clearTimeout(deadline);
            active.removeEventListener('icegatheringstatechange', check);
            resolve();
          };
          const deadline = setTimeout(finish, 4500);
          active.addEventListener('icegatheringstatechange', check);
          check();
        });
      }
      if (peer !== active) return;
      return active.localDescription.sdp;
    };
    async function start() {
      if (peer) return;
      const active = new RTCPeerConnection({ iceServers:[{ urls:'stun:stun.l.google.com:19302' }] });
      peer = active;
      try {
        active.onconnectionstatechange = () => {
          if (peer !== active) return;
          if (active.connectionState === 'connected') {
            clearTimeout(timer);
            status.textContent = sender ? 'Camera is live.' : 'Live camera';
          }
          if (active.connectionState === 'failed') fail(Error('Could not connect the camera across these networks.'));
        };
        if (sender) {
          status.textContent = 'Opening the rear camera…';
          const camera = await navigator.mediaDevices.getUserMedia({
            audio:false, video:{ facingMode:{ideal:'environment'}, width:{ideal:854}, height:{ideal:480}, frameRate:{ideal:24,max:30} }
          });
          if (peer !== active) {
            camera.getTracks().forEach(track => track.stop());
            return;
          }
          stream = camera;
          video.srcObject = camera;
          video.hidden = false;
          stream.getVideoTracks().forEach(track => active.addTrack(track, stream));
          const offer = await negotiate(active, 'offer');
          if (!offer) return;
          started = true;
          await signal('videoOffer', { offer });
          if (peer !== active) return;
          status.textContent = 'Camera ready. Waiting for a viewer…';
          const check = async () => {
            if (peer !== active) return;
            try {
              const { answer } = await signal('videoRead');
              if (peer !== active) return;
              if (!answer) {
                timer = setTimeout(check, 1000);
                return;
              }
              await active.setRemoteDescription({ type:'answer', sdp:answer });
            } catch (error) { if (peer === active) fail(error); }
          };
          check();
        } else {
          status.textContent = 'Looking for the shared camera…';
          const { offer, occupied } = await signal('videoRead');
          if (peer !== active) return;
          if (!offer || occupied) throw Error(occupied ? 'A viewer is already connected. Ask the sender to restart the camera.' : 'The sender has not started the camera.');
          active.ontrack = event => {
            if (peer !== active) return;
            video.srcObject = event.streams[0] || new MediaStream([event.track]);
            video.hidden = false;
          };
          await active.setRemoteDescription({ type:'offer', sdp:offer });
          const answer = await negotiate(active, 'answer');
          if (!answer) return;
          await signal('videoAnswer', { offer, answer });
          if (peer !== active) return;
          if (active.connectionState !== 'connected') {
            status.textContent = 'Connecting to the camera…';
            timer = setTimeout(() => fail(Error('Camera connection timed out. Try putting both devices on the same Wi-Fi.')), 15000);
          }
        }
      } catch (error) { if (peer === active) fail(error); }
    }
    return { start, stop };
  }

  window.speedometerWebFeatures = { route, video, place, share, cameraSession, live: Boolean(relay) };
})();
