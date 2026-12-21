import React, {useRef, useEffect} from 'react';
import {SafeAreaView} from 'react-native';
import {WebView} from 'react-native-webview';
import * as Location from 'expo-location';
import {activateKeepAwakeAsync,deactivateKeepAwake} from 'expo-keep-awake';
import html from './dashboard';
const bridge = `(function(){const callbacks={};let next=0;const send=m=>window.ReactNativeWebView.postMessage(JSON.stringify(m));window.nativeLocation=(id,pos,err)=>{const c=callbacks[id];if(c)err?c.error&&c.error(err):c.success(pos);};Object.defineProperty(navigator,'geolocation',{configurable:true,value:{watchPosition(success,error){const id=++next;callbacks[id]={success,error};send({type:'watch',id});return id;},clearWatch(id){delete callbacks[id];send({type:'clear',id});}}});Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{async request(){send({type:'awake',value:true});return {addEventListener(){},async release(){send({type:'awake',value:false});}};}}});})();true;`;
export default function App(){
 const web=useRef(null), watches=useRef(new Map()), cancelled=useRef(new Set());
 const deliver=(id,pos,err=null)=>web.current?.injectJavaScript(`window.nativeLocation(${JSON.stringify(id)},${JSON.stringify(pos)},${JSON.stringify(err)});true;`);
 useEffect(()=>()=>{watches.current.forEach(w=>w.remove());deactivateKeepAwake('dashboard');},[]);
 async function onMessage(event){let m;try{m=JSON.parse(event.nativeEvent.data);
 if(m.type==='clear'){cancelled.current.add(m.id);watches.current.get(m.id)?.remove();watches.current.delete(m.id);}
 if(m.type==='awake'){if(m.value)await activateKeepAwakeAsync('dashboard');else deactivateKeepAwake('dashboard');}
 if(m.type==='watch'){const p=await Location.requestForegroundPermissionsAsync();if(cancelled.current.has(m.id))return;if(!p.granted){deliver(m.id,null,{code:1,message:'Permission denied'});return;}const w=await Location.watchPositionAsync({accuracy:Location.Accuracy.BestForNavigation,timeInterval:1000,distanceInterval:0},pos=>deliver(m.id,pos));if(cancelled.current.has(m.id))w.remove();else watches.current.set(m.id,w);}
 }catch(e){if(m?.type==='watch')deliver(m.id,null,{code:2,message:e.message});}}
 return <SafeAreaView style={{flex:1,backgroundColor:'#04060b'}}><WebView ref={web} source={{html:html.replace('<head>','<head><script>'+bridge+'</script>'),baseUrl:'https://speedometer.local'}} originWhitelist={['https://speedometer.local']} onMessage={onMessage} javaScriptEnabled domStorageEnabled style={{flex:1,backgroundColor:'#04060b'}} /></SafeAreaView>;
}
