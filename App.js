import React, {useRef, useEffect} from 'react';
import {Linking, SafeAreaView} from 'react-native';
import {WebView} from 'react-native-webview';
import * as Location from 'expo-location';
import {activateKeepAwakeAsync,deactivateKeepAwake} from 'expo-keep-awake';
import { requireOptionalNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Pedometer } from 'expo-sensors';
import html from './dashboard';

const overlay = requireOptionalNativeModule('SpeedometerOverlay');
const localEtaOrigin = __DEV__ ? process.env.EXPO_PUBLIC_SPEEDOMETER_LAN_ETA_ORIGIN : '';
const localEtaEnabled = /^http:\/\/(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)[\d.]+:\d+$/.test(localEtaOrigin || '');
const dashboardOrigin = localEtaEnabled ? localEtaOrigin : 'https://speedometer.local';
const localSavedStops = __DEV__ ? process.env.EXPO_PUBLIC_SPEEDOMETER_SAVED_STOPS : '';
const localEtaConfig = localEtaEnabled ? '<meta name="speedometer-routes-endpoint" content="/eta">' : '';
const localStopsConfig = localEtaEnabled && localSavedStops
  ? '<script id="savedStops" type="application/json">' + localSavedStops.replaceAll('<', '\\u003c') + '</script>'
  : '';
const bridge = `(function(){const callbacks={};let next=0;const send=m=>window.ReactNativeWebView.postMessage(JSON.stringify(m));window.nativeLocation=(id,pos,err)=>{const c=callbacks[id];if(c)err?c.error&&c.error(err):c.success(pos);};Object.defineProperty(navigator,'geolocation',{configurable:true,value:{watchPosition(success,error){const id=++next;callbacks[id]={success,error};send({type:'watch',id});return id;},clearWatch(id){delete callbacks[id];send({type:'clear',id});}}});Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{async request(){send({type:'awake',value:true});return {addEventListener(){},async release(){send({type:'awake',value:false});}};}}});})();true;`;
export default function App(){
 const web=useRef(null), watches=useRef(new Map()), cancelled=useRef(new Set());
 const stepWatch = useRef(null);
 const clearStepWatch = () => {
   stepWatch.current?.subscription?.remove();
   stepWatch.current = null;
 };
 const overlayStatus = text => web.current?.injectJavaScript(`window.setSpeedometerOverlayStatus(${JSON.stringify(text)});true;`);
 const deliver=(id,pos,err=null)=>web.current?.injectJavaScript(`window.nativeLocation(${JSON.stringify(id)},${JSON.stringify(pos)},${JSON.stringify(err)});true;`);
 useEffect(()=>()=>{watches.current.forEach(w=>w.remove());stepWatch.current?.subscription?.remove();stepWatch.current=null;deactivateKeepAwake('dashboard');},[]);
 async function onMessage(event){let m;try{m=JSON.parse(event.nativeEvent.data);
 if (m.type === 'weatherFlash') {
   await overlay?.pulseWeatherFlash?.();
   return;
 }
 if (m.type === 'walkingSteps' && Number.isSafeInteger(m.id)) {
   clearStepWatch();
   if (!m.enabled) return;
   const request = { subscription: null };
   stepWatch.current = request;
   const status = available => web.current?.injectJavaScript(
     'window.setWalkingStepStatus?.(' + m.id + ',' + available + ');true;'
   );
   try {
     const available = await Pedometer.isAvailableAsync();
     if (stepWatch.current !== request) return;
     const allowed = available && (await Pedometer.requestPermissionsAsync()).granted;
     if (stepWatch.current !== request) return;
     if (allowed) {
       request.subscription = Pedometer.watchStepCount(({steps}) => {
         if (stepWatch.current !== request || !Number.isSafeInteger(steps)) return;
         web.current?.injectJavaScript('window.updateWalkingSteps?.(' + m.id + ',' + steps + ',' + Date.now() + ');true;');
       });
     }
     status(allowed);
   } catch {
     if (stepWatch.current === request) status(false);
   }
   return;
 }
 if (m.type === 'exportTrips' && typeof m.csv === 'string' && m.csv.length < 500000) {
   const file = new File(Paths.cache, 'speedometer-trips.csv');
   file.create({overwrite:true});
   file.write(m.csv);
   if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, {mimeType:'text/csv', dialogTitle:'Export trips'});
 }
 if (m.type === 'startOverlay' && overlay) {
   const permission = await Location.requestForegroundPermissionsAsync();
   if (!permission.granted || permission.android?.accuracy === 'coarse') overlayStatus('Allow precise location to start the overlay.');
   else if (overlay.startConfigured) {
     overlayStatus(await overlay.startConfigured(
       Number(m.offset) || 0, Number(m.percent) || 0, m.layout === 'round' ? 'round' : 'digital',
       typeof m.size === 'string' ? m.size : 'compact', Number(m.opacity) || 90, m.showHeading !== false,
       Number(m.topSpeed) || 120
     ));
   } else overlayStatus(await overlay.start(Number(m.offset) || 0, Number(m.percent) || 0));
 }
 if (m.type === 'openOverlayMaps' && overlay?.openMaps) {
   overlayStatus(await overlay.openMaps());
 }
 if (m.type === 'navigateToDestination' && typeof m.destination === 'string' &&
     m.destination.trim() && m.destination.length <= 200) {
   try {
     if (overlay?.navigateTo) {
       const error = await overlay.navigateTo(m.destination.trim());
       if (error) web.current?.injectJavaScript('window.showMapsLaunchError?.();true;');
     } else {
       const destination = encodeURIComponent(m.destination.trim());
       await Linking.openURL('https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=' + destination);
     }
   } catch {
     web.current?.injectJavaScript('window.showMapsLaunchError?.();true;');
   }
 }
 if (m.type === 'stopOverlay' && overlay) {
   await overlay.stop();
   overlayStatus('Overlay stopped.');
 }
 if(m.type==='clear'){cancelled.current.add(m.id);watches.current.get(m.id)?.remove();watches.current.delete(m.id);}
 if(m.type==='awake'){if(m.value)await activateKeepAwakeAsync('dashboard');else deactivateKeepAwake('dashboard');}
 if(m.type==='watch'){const p=await Location.requestForegroundPermissionsAsync();if(cancelled.current.has(m.id))return;if(!p.granted){deliver(m.id,null,{code:1,message:'Permission denied'});return;}const w=await Location.watchPositionAsync({accuracy:Location.Accuracy.BestForNavigation,timeInterval:1000,distanceInterval:0},pos=>deliver(m.id,pos));if(cancelled.current.has(m.id))w.remove();else watches.current.set(m.id,w);}
 }catch(e){if(m?.type==='watch')deliver(m.id,null,{code:2,message:e.message,fatal:true}); else if(m?.type==='startOverlay'||m?.type==='stopOverlay'||m?.type==='openOverlayMaps')overlayStatus('Could not change the overlay. Try again from Speedometer.');}}
 return <SafeAreaView style={{flex:1,backgroundColor:'#04060b'}}><WebView ref={web} source={{html:html.replace('<head>',()=>'<head>'+localEtaConfig+localStopsConfig+'<script>window.speedometerOverlayAvailable='+Boolean(overlay)+';window.speedometerOverlayConfigurable='+Boolean(overlay?.startConfigured)+';window.speedometerWeatherFlashAvailable='+Boolean(overlay?.pulseWeatherFlash)+';'+bridge+'</script>'),baseUrl:dashboardOrigin}} originWhitelist={[dashboardOrigin]} onMessage={onMessage} onLoadStart={clearStepWatch} allowsInlineMediaPlayback mediaCapturePermissionGrantType="prompt" javaScriptEnabled domStorageEnabled style={{flex:1,backgroundColor:'#04060b'}} /></SafeAreaView>;
}
