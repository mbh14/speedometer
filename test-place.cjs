const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const browserCode=fs.readFileSync('browser-features.js','utf8');
const browser = {window:{},document:{addEventListener(){},querySelector(){return null;}},indexedDB:{open(){return {}}}, URLSearchParams, AbortController, AbortSignal:{},setTimeout,clearTimeout,fetch:async()=>({ok:true,json:async()=>({locality:' Test Locality ',city:'Test City',principalSubdivision:'Test Region'})})};
vm.createContext(browser);vm.runInContext(browserCode,browser);
const place=browser.window.speedometerWebFeatures.place;
(async()=>{
 const sample={latitude:40.7,longitude:-74.1};
 assert.equal(await place(sample),'Test Locality, Test City');
 browser.fetch=async()=>({ok:true,json:async()=>({city:'Test City',principalSubdivision:'Test City',countryName:'Pakistan'})});
 assert.equal(await place(sample),'Test City, Pakistan');
 browser.fetch=async()=>({ok:false,status:503});
 await assert.rejects(place(sample),/HTTP 503/);
 browser.fetch=async()=>{throw Error('network failed')};
 await assert.rejects(place(sample),/network failed/);
 assert.equal(await place({latitude:NaN,longitude:0}),'');
 browser.AbortController=undefined;
 browser.fetch=async()=>({ok:true,json:async()=>({locality:'Test Locality'})});
 assert.equal(await place(sample),'Test Locality');
 // Accelerate timeout for this isolated test.
 browser.setTimeout=(fn)=>setTimeout(fn,1);
 browser.fetch=()=>new Promise(()=>{});
 await assert.rejects(place(sample),/timed out/);
 // Use the public Boocha place node in the published map, not device coordinates.
 const localParts=Array.from({length:6},(_,i)=>JSON.parse(fs.readFileSync('place-data/pk-'+(i+1)+'.json','utf8')));
 const village=localParts.flatMap(part=>part.places).find(row=>row[2]==='Boocha');
 assert.ok(village,'public map includes Boocha');
 const boocha={latitude:village[0]/100000,longitude:village[1]/100000};
 browser.setTimeout=setTimeout;
 let assetRequests=0, geocodingRequests=0;
 browser.fetch=async url=>{
   if(url.startsWith('./place-data/')){
     assetRequests++;
     return {ok:true,json:async()=>localParts[Number(url.match(/pk-(\d+)/)[1])-1]};
   }
   geocodingRequests++;
   return {ok:true,json:async()=>({countryCode:'PK',locality:'Gujar Khan',city:'Gujar Khan',principalSubdivision:'Punjab'})};
 };
 let nearby=await place(boocha);
 assert.equal(nearby.label,'Boocha, Rawalpindi');assert.equal(nearby.approximate,true);
 assert.equal(assetRequests,6);
 // A synthetic point roughly 800 m north of the mapped village still resolves to a nearby village.
 nearby=await place({latitude:boocha.latitude+0.007,longitude:boocha.longitude-0.003});
 assert.equal(nearby.label,'Boocha, Rawalpindi');
 assert.equal(assetRequests,6,'static index loaded only once');
 browser.fetch=async()=>{throw Error('provider offline');};
 assert.equal((await place(boocha)).label,'Boocha, Rawalpindi');
 browser.fetch=async()=>({ok:true,json:async()=>({countryCode:'IN',locality:'Other locality',city:'Other city'})});
 assert.equal(await place(boocha),'Other locality, Other city','country mismatch does not use the local index');
 browser.fetch=async()=>({ok:true,json:async()=>({countryCode:'PK',locality:'Gujar Khan',city:'Gujar Khan',principalSubdivision:'Punjab',localityInfo:{administrative:[{name:'Rawalpindi District',adminLevel:6}]}})});
 assert.equal(await place({latitude:24,longitude:60}),'Gujar Khan, Rawalpindi','no local point: broader locality and district');
 console.log('PASS 30,061-place local map, Boocha district, nearby synthetic fix, single asset load, provider outage, country guard and broad fallback');
 console.log('PASS provider success, deduplication, fallback fields, HTTP/network error, invalid GPS, no AbortSignal.timeout or AbortController, timeout');
 for(const file of ['index.html','dashboard.html']){
  const html=fs.readFileSync(file,'utf8');
  const script=[...html.matchAll(/<script>\s*([\s\S]*?)<\/script>/g)].sort((a,b)=>b[1].length-a[1].length)[0][1];
  new vm.Script(script);
  const start=script.indexOf('      function routeFixIsFresh(now)');
  const end=script.indexOf('      function renderRoute(now',start);
  const nodes={};let now=1000000;
  const context={window:{speedometerWebFeatures:{place:async()=>{context.count++;return 'Test City'}}},document:{hidden:false},state:{placeNamesEnabled:false,timeEtaPlacement:'above'},watchId:1,lastRouteFix:{latitude:33.7,longitude:73.1,timestamp:now},GPS_FIX_TIMEOUT_MS:3500,Date:{now:()=>now},haversineMeters:(a,b,c,d)=>Math.hypot(a-c,b-d)*100000,el:id=>nodes[id]??(nodes[id]={textContent:'',open:true}),count:0};
  vm.createContext(context);vm.runInContext(script.slice(start,end),context);
  vm.runInContext('lastPlaceFix = lastRouteFix; renderCurrentLocation()',context);
  assert.equal(context.count,0);assert.equal(nodes.currentLocationValue.textContent,'33.7000, 73.1000');
  context.state.placeNamesEnabled=true;vm.runInContext('renderCurrentLocation()',context);
  await new Promise(r=>setImmediate(r));
  assert.equal(nodes.currentLocationValue.textContent,'Test City');assert.equal(context.count,1);
  vm.runInContext("placeAttempt = null; currentPlace = null",context);
  context.window.speedometerWebFeatures.place=async()=>{context.count++;return {label:'Boocha, Rawalpindi',approximate:true}};
  vm.runInContext('renderCurrentLocation()',context);
  await new Promise(r=>setImmediate(r));
  assert.equal(nodes.currentLocationValue.textContent,'Boocha, Rawalpindi');
  assert.equal(nodes.currentLocationLabel.textContent,'Nearby location');
  assert.equal(nodes.localPlaceCredit.hidden,false);
  now+=4000;context.lastRouteFix=null;vm.runInContext('renderCurrentLocation()',context);
  assert.equal(nodes.currentLocationValue.textContent,'Boocha, Rawalpindi');assert.equal(nodes.currentLocationLabel.textContent,'Last known location');
  assert.equal(context.count,2,'no stale-coordinate lookup');
  context.state.placeNamesEnabled=false;vm.runInContext('currentPlace = null; placeAttempt = null; renderCurrentLocation()',context);
  assert.equal(nodes.currentLocationValue.textContent,'33.7000, 73.1000');
  context.state.placeNamesEnabled=true;context.lastRouteFix={latitude:33.8,longitude:73.1,timestamp:now};
  context.window.speedometerWebFeatures.place=async()=>{throw Error('Place-name service returned HTTP 503.')};
  vm.runInContext('lastPlaceFix=lastRouteFix; renderCurrentLocation()',context);
  await new Promise(r=>setImmediate(r));
  assert.match(nodes.placeNameStatus.textContent,/HTTP 503/);
  context.watchId=null;context.lastRouteFix=null;vm.runInContext('lastPlaceFix=null; currentPlace=null; placeAttempt=null; renderCurrentLocation()',context);
  assert.equal(nodes.currentLocationValue.textContent,'GPS off');
  assert.equal((html.match(/browser-features\.js\?v=4/g)||[]).length,1);
  console.log(file+': PASS inline JS syntax, consent, lookup, cache, stale location, opt-out, failure, GPS stopped, shared helper');
 }
})().catch(e=>{console.error(e);process.exitCode=1});
