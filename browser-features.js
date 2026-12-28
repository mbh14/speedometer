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
  const place = async ({latitude,longitude}) => {
    const query = new URLSearchParams({ latitude, longitude, localityLanguage:'en' });
    try {
      const result = await fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?' + query, {
        signal:AbortSignal.timeout(10000), credentials:'omit', referrerPolicy:'no-referrer'
      });
      if (!result.ok) return '';
      const data = await result.json();
      return [...new Set([data.locality,data.city,data.principalSubdivision].filter(Boolean))].slice(0,2).join(', ').slice(0,160);
    } catch { return ''; }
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
  window.speedometerWebFeatures = { route, video, place, share, live: Boolean(relay) };
})();
