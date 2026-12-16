import WebRTCClient from "./webrtc";
import DataLogScreen from "./DataLogScreen";
import BC832Diagnostic from "./BC832Diagnostic";
import { createBC832Transport, createBC832Sink, pushBC832Event, BC832_EVENT } from "./BC832Transport";
import { monitorBC832Events, monitorBC832Disconnection } from "./BC832Ble";
import{useState,useRef,useEffect,useCallback}from'react';
import{AsyncStorage}from'react-native';
import{View,Text,TextInput,TouchableOpacity,ScrollView,StyleSheet,StatusBar,NativeModules,NativeEventEmitter,Platform,AppState}from'react-native';
import{SafeAreaView}from'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system';
import NfcManager,{NfcTech}from'react-native-nfc-manager';

const C={bg0:'#03060A',bg1:'#080F18',bg2:'#0D1A2A',b1:'#1A2E45',b2:'#1F3A55',c1:'#00D4FF',c2:'#FF6600',c3:'#39FF14',c4:'#FF2D78',c5:'#A855F7',t1:'#E2EEF9',t2:'#7FA8CC',t3:'#3D6080'};
const SERVER_URL='ws://185.144.71.193:8080';

function bH(b=[]){return Array.from(b).map(x=>(x&0xFF).toString(16).toUpperCase().padStart(2,'0')).join('')}
function hB(h=''){const c=h.replace(/\s/g,'');return Array.from({length:c.length/2},(_,i)=>parseInt(c.substring(i*2,i*2+2),16))}
function fT(ts){const d=new Date(ts);return`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`}

function sha256(ascii){
function rightRotate(value,amount){return(value>>>amount)|(value<<(32-amount));}
var mathPow=Math.pow,maxWord=mathPow(2,32),lengthProperty='length',i,j,result='',words=[],asciiBitLength=ascii[lengthProperty]*8;
var hash=[],k=[],primeCounter=0,isComposite={};
for(var candidate=2;primeCounter<64;candidate++){
if(!isComposite[candidate]){
for(i=0;i<313;i+=candidate)isComposite[i]=candidate;
hash[primeCounter]=(mathPow(candidate,.5)*maxWord)|0;
k[primeCounter++]=(mathPow(candidate,1/3)*maxWord)|0;
}}
ascii+='\x80';
while(ascii[lengthProperty]%64-56)ascii+='\x00';
for(i=0;i<ascii[lengthProperty];i++){
j=ascii.charCodeAt(i);
if(j>>8)return'';
words[i>>2]|=j<<((3-i)%4)*8;
}
words[words[lengthProperty]]=((asciiBitLength/maxWord)|0);
words[words[lengthProperty]]=asciiBitLength;
for(j=0;j<words[lengthProperty];){
var w=words.slice(j,j+=16),oldHash=hash.slice(0),h=hash.slice(0);
for(i=0;i<64;i++){
var w15=w[i-15],w2=w[i-2];
var a=h[0],e=h[4];
var temp1=h[7]+(rightRotate(e,6)^rightRotate(e,11)^rightRotate(e,25))+((e&h[5])^((~e)&h[6]))+k[i]+
(w[i]=(i<16)?w[i]:(w[i-16]+(rightRotate(w15,7)^rightRotate(w15,18)^(w15>>>3))+w[i-7]+(rightRotate(w2,17)^rightRotate(w2,19)^(w2>>>10)))|0);
var temp2=(rightRotate(a,2)^rightRotate(a,13)^rightRotate(a,22))+((a&h[1])^(a&h[2])^(h[1]&h[2]));
h=[(temp1+temp2)|0].concat(h);
h[4]=(h[4]+temp1)|0;
h.pop();
}
for(i=0;i<8;i++)hash[i]=(hash[i]+h[i])|0;
}
for(i=0;i<8;i++)for(j=3;j+1;j--){
var b=(hash[i]>>(j*8))&255;
result+=(b<16?'0':'')+b.toString(16);
}
return result;
}

// Reset complet NFC - rezolva "only one card at a time"
async function resetNfc(){
try{await NfcManager.cancelTechnologyRequest();}catch(e){}
try{await NfcManager.unregisterTagEvent();}catch(e){}
try{await NfcManager.stop();}catch(e){}
await new Promise(r=>setTimeout(r,600));
try{await NfcManager.start();}catch(e){}
await new Promise(r=>setTimeout(r,200));
}

export default function App(){
// DATA_LOG_INTEGRATION_V1
const[dataLogOpen,setDataLogOpen]=useState(false);
const[bc832Open,setBc832Open]=useState(false);
const[nfcSource,setNfcSource]=useState('internal');
const[bc832Connection,setBc832Connection]=useState('Deconectat');
const[bc832ReaderStatus,setBc832ReaderStatus]=useState(null);
const dataLogSession=useRef(
  Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10)
);

const ACTIVATION_HASH='bf684d927bf2f086dd35076cddea5448e38bb0790e276008a94be0808de033f7';
const ACTIVATION_FILE=FileSystem.documentDirectory+'nfctuneless.activation';
const[activated,setActivated]=useState(null);
const[activationCode,setActivationCode]=useState('');
const[activationError,setActivationError]=useState('');

const[mode,setMode]=useState(null);
const[loading,setLoading]=useState(true);
const ws=useRef(null);
const rtc=useRef(null);
const pending=useRef({});
const isoDepRef=useRef(null);
const bc832TransportRef=useRef(null);
const bc832SinkRef=useRef(null);
const bc832DeviceRef=useRef(null);
const bc832EventSubRef=useRef(null);
const bc832DiscSubRef=useRef(null);
const onBc832EventRef=useRef(null);
const nfcSourceRef=useRef("internal");
useEffect(()=>{nfcSourceRef.current=nfcSource;},[nfcSource]);
const readerRelay=useRef(false);
const hceEmitterRef=useRef(null);
const keepAliveRef=useRef(null);
const apduBusyRef=useRef(false);
const keepAliveBusyRef=useRef(false);
const processedApduRef=useRef({});
const autoRestartRef=useRef(true);
const clientsRef=useRef([]);
const myIdRef=useRef(null);
const modeRef=useRef(null);
const connectingCard=useRef(false);
const connectingHce=useRef(false);

const[st,setSt]=useState('disconnected');
const[myId,setMyId]=useState(null);
const[clients,setClients]=useState([]);
const[logs,setLogs]=useState([]);
const[cardOk,setCardOk]=useState(false);
const[remoteCardOk,setRemoteCardOk]=useState(false);
const[hceActive,setHceActive]=useState(false);
const[nfcOk,setNfcOk]=useState(false);
const[stats,setStats]=useState({total:0,ok:0,fail:0});

// Indicatorul deriva din sesiunea activa (cardOk), nu din ultima
// valoare memorata 0x06 care ramanea inghetata dupa ridicarea cardului.
const bc832CardDetected=nfcSource==="external"&&bc832Connection==="Conectat"&&cardOk;


// DATA_LOG_REAL_APDU_V2
// Nu modifică jurnalul vizibil de pe ecranul principal.
const saveApduHex=(role,direction,requestId,value)=>{
  try{
    const hex=String(value||'')
      .replace(/\s/g,'')
      .toUpperCase();

    if(
      !hex ||
      hex.length%2!==0 ||
      !/^[0-9A-F]+$/.test(hex)
    )return;

    NativeModules.DataLogModule?.appendApdu(
      dataLogSession.current,
      role,
      direction,
      String(requestId||''),
      hex
    ).catch(()=>{});
  }catch(e){}
};

const addLog=useCallback((msg,color)=>{
setLogs(p=>[{msg,color:color||C.t2,ts:Date.now()},...p].slice(0,50));
},[]);

useEffect(()=>{modeRef.current=mode;},[mode]);
useEffect(()=>{clientsRef.current=clients;},[clients]);
useEffect(()=>{myIdRef.current=myId;},[myId]);

// Verificare activare + restaurare rol
useEffect(()=>{
(async()=>{
try{
const info=await FileSystem.getInfoAsync(ACTIVATION_FILE);
setActivated(info.exists);
}catch(e){
setActivated(false);
}

try{
const saved=await AsyncStorage.getItem('role');
if(saved==='A'||saved==='B'){setMode(saved);}
}catch(e){}

setLoading(false);
})();
},[]);

// NFC Init
useEffect(()=>{
let mounted=true;
const initNfc=async()=>{
try{
await new Promise(r=>setTimeout(r,1000));
let ok=false;
try{ok=await NfcManager.isSupported();}catch(e){ok=true;}
setNfcOk(ok);
if(ok){
try{await NfcManager.start();}catch(e){}
}
}catch(e){}
};
initNfc();
return()=>{
mounted=false;
autoRestartRef.current=false;
try{NfcManager.cancelTechnologyRequest();}catch(e){}
if(keepAliveRef.current)clearInterval(keepAliveRef.current);
};
},[]);

// Disconnect card complet
const disconnectCard=useCallback(async(fullReset=false)=>{
if(keepAliveRef.current){clearInterval(keepAliveRef.current);keepAliveRef.current=null;}
// Cardul publicat apartine transportului activ, nu sursei selectate:
// selectorul schimba nfcSourceRef inainte de a apela disconnectCard().
const wasExternal=readerRelay.current&&!!bc832TransportRef.current;
const wasPublished=readerRelay.current;
readerRelay.current=false;
isoDepRef.current=null;
setCardOk(false);
try{await bc832TransportRef.current?.close();}catch(e){}
bc832TransportRef.current=null;
bc832SinkRef.current=null;
if(wasPublished){
  addLog(wasExternal?'❌ Card BC832 removed':'❌ Card removed',C.c4);
  sendToPeer({type:'CARD_STATUS',connected:false});
}
try{await NfcManager.cancelTechnologyRequest();}catch(e){}
if(fullReset)await resetNfc();
},[addLog,sendToPeer]);

// Transceive rutat: antena telefonului sau transport BC832
const activeTransceive=useCallback(async(bytes)=>{
  const t=bc832TransportRef.current;
  if(nfcSourceRef.current==='external'){
    if(!t)throw new Error('BC832 neconectat');
    return t.transceive(bytes);
  }
  return NfcManager.isoDepHandler.transceive(bytes);
},[]);

// Trimite un mesaj catre celalalt telefon: WebRTC daca e deschis, altfel WS cu target.
const sendToPeer=useCallback((msg)=>{
  if(rtc.current?.channel?.readyState==='open'){
    rtc.current.send(JSON.stringify(msg));
    return true;
  }
  const target=clientsRef.current.find(c=>c.id!==myIdRef.current);
  if(ws.current?.readyState===1&&target){
    ws.current.send(JSON.stringify({...msg,targetClientId:target.id}));
    return true;
  }
  return false;
},[]);

// Retrimite starea cardului cand canalul se deschide (sursa externa)
const pushCardState=useCallback(()=>{
  const tag=isoDepRef.current;
  if(!tag||!readerRelay.current)return;
  const send=(o)=>sendToPeer(o);
  if(tag.uid&&tag.uid.length){
    send({type:'NFC_TAG_READ',uid:tag.id,techTypes:['Nfc'+tag.technology],tagRaw:{id:tag.id,technology:tag.technology}});
  }
  send({type:'CARD_STATUS',connected:true});
},[]);

const ensureBc832Foreground=useCallback(()=>{
  if(Platform.OS!=='android')return;
  const{HceModule}=NativeModules;
  try{HceModule?.startForegroundService&&HceModule.startForegroundService();}catch(e){}
},[]);

const stopBc832Monitor=useCallback(()=>{
  try{bc832EventSubRef.current?.remove();}catch(e){}
  bc832EventSubRef.current=null;
  try{bc832DiscSubRef.current?.remove();}catch(e){}
  bc832DiscSubRef.current=null;
},[]);

const onBc832DeviceReady=useCallback((device)=>{
  bc832DeviceRef.current=device;

  ensureBc832Foreground();

  try{bc832EventSubRef.current?.remove();}catch(e){}
  try{bc832DiscSubRef.current?.remove();}catch(e){}

  bc832EventSubRef.current=monitorBC832Events(
    device,
    status=>{
      addLog('EVENT 0x'+status.code.toString(16).padStart(2,'0'),C.t2);
      setBc832ReaderStatus(status);
      if(bc832SinkRef.current)pushBC832Event(bc832SinkRef.current,status.code);
      onBc832EventRef.current?.(status.code);
    },
    e=>{
      const msg=(e&&e.message)?e.message:String(e);
      const benign=/cancelled|disconnected/i.test(msg);
      if(benign){
        addLog('EVENT benign: '+msg,C.t2);
      }else{
        addLog('EVENT err: '+msg+' ['+(e&&e.errorCode)+'/'+(e&&e.attErrorCode)+']',C.c4);
      }
    }
  );

  bc832DiscSubRef.current=monitorBC832Disconnection(
    device.id,
    ()=>{
      try{bc832EventSubRef.current?.remove();}catch(e){}
      bc832EventSubRef.current=null;
      bc832DeviceRef.current=null;
    }
  );
    if(nfcSourceRef.current==='external'){
      setTimeout(()=>{
        if(nfcSourceRef.current==='external'&&
           bc832DeviceRef.current===device&&!readerRelay.current){
          connectCard();
        }
      },500);
    }
},[addLog]);


// Sesiunea externa trebuie sa traiasca pana la terminarea schimbului APDU.
// Un 0x13/0x12 din firmware se repara in fundal, fara sa declaram cardul
// scos: cardOk ramane true, iar telefonul A nu primeste CARD_STATUS:false.
const rearmExternal=useCallback(async()=>{
if(nfcSourceRef.current!=='external')return;
const dev=bc832DeviceRef.current;
if(!dev)return;
try{await bc832TransportRef.current?.close();}catch(e){}
bc832TransportRef.current=null;
if(!bc832SinkRef.current)bc832SinkRef.current=createBC832Sink();
const t=createBC832Transport({
  device:dev,
  sink:bc832SinkRef.current,
  technology:'auto',
  log: msg => addLog('BC832: ' + msg, C.t2),
});
bc832TransportRef.current=t;
try{
  const tag=await t.open();
  if(bc832TransportRef.current!==t)return;
  isoDepRef.current=tag;
  readerRelay.current=true;
  setCardOk(true);
}catch(e){
  addLog('BC832 rearm: '+(e.message||e),C.t3);
}
},[addLog]);

const onBc832Event=useCallback((code)=>{
  if(nfcSourceRef.current!=='external')return;
  if(code===BC832_EVENT.CARD_DETECTED){
    // Firmware emite 0x06 si din LPCD autonom, cu UID vechi.
    // Pornim citirea doar cand nu avem deja sesiune si suntem pe extern.
    if(
      nfcSourceRef.current==='external' &&
      !readerRelay.current &&
      !connectingCard.current &&
      !bc832TransportRef.current
    ){
      connectCard();
    }
  }else if(
    code===BC832_EVENT.CARD_ABSENT||
    code===BC832_EVENT.LINK_LOST||
    code===BC832_EVENT.INCOMPATIBLE
  ){
    if(readerRelay.current)disconnectCard();
  }else if(
    code===BC832_EVENT.CLIENT_TIMEOUT||
    code===BC832_EVENT.APDU_SESSION_DONE
  ){
    // Sesiunea NU se declara terminata cat timp cardul e in camp: un 0x13
    // sau 0x12 inseamna doar ca firmware-ul si-a reinnoit fereastra interna.
    // Rearmam transportul in fundal, pastrand cardOk si CARD_STATUS true.
    if(readerRelay.current&&!connectingCard.current&&!apduBusyRef.current){
      rearmExternal();
    }
  }
},[]);
onBc832EventRef.current=onBc832Event;

// Connect card fizic (Telefon B)
const connectCard=useCallback(async()=>{
if(connectingCard.current)return;
connectingCard.current=true;

try{
// Reset complet inainte de orice
await disconnectCard(false);
addLog('Hold card near phone',C.t2);

// Sursa externa: transport BLE catre BC832
if(nfcSourceRef.current==='external'){
  addLog('BC832: deschid sesiune',C.t2);
if(!bc832DeviceRef.current){
  addLog('BC832 neconectat: conecteaza Bluetooth',C.c4);
  connectingCard.current=false;
  return;
}
  if(!bc832SinkRef.current)bc832SinkRef.current=createBC832Sink();
  const t=createBC832Transport({
    device:bc832DeviceRef.current,
    sink:bc832SinkRef.current,
    technology:'auto',
    log: msg => addLog('BC832: ' + msg, C.t2),
  });
  bc832TransportRef.current=t;
  const tag=await t.open();
  isoDepRef.current=tag;
  readerRelay.current=true;
  setCardOk(true);
  if(tag.uid&&tag.uid.length){
    const tagMsg={type:'NFC_TAG_READ',uid:tag.id,techTypes:['Nfc'+tag.technology],tagRaw:{id:tag.id,technology:tag.technology}};
    if(!sendToPeer(tagMsg))addLog('⚠️ A nu e conectat',C.c4);
  }else{
    addLog('UID indisponibil pe GATT, continui fara el',C.t2);
  }
  addLog('✅ Card BC832 ready',C.c3);
  const on={type:'CARD_STATUS',connected:true};
  if(!sendToPeer(on))addLog('⚠️ CARD_STATUS nu a plecat',C.c4);
    // Fara keepalive APDU. Firmware-ul foloseste 3s pentru descoperire,
    // 60s de inactivitate a clientului si o sonda de prezenta la 1s.
    // Cardul absent vine pe eveniment (0x0B), nu prin timeout.
  connectingCard.current=false;
  return;
}


// Recupereaza cardul primit prin Android Tag Dispatch.
try { await NfcManager.getLaunchTagEvent(); } catch (e) {}
await NfcManager.requestTechnology([NfcTech.IsoDep]);

try{
await NfcManager.setTimeout(400);
}catch(e){}

const tag=await NfcManager.getTag();
if(!tag)throw new Error('Tag null');



if(tag.id){

const tagInfoMsg={
type:'NFC_TAG_READ',
uid:tag.id,
techTypes:tag.techTypes||[],
atqa:tag.atqa||tag.ATQA||null,
sak:tag.sak||tag.SAK||null,
ats:tag.ats||tag.ATS||null,
tagRaw:tag
};
if(rtc.current?.channel?.readyState==='open'){
rtc.current.send(JSON.stringify(tagInfoMsg));
}else if(ws.current?.readyState===1){
ws.current.send(JSON.stringify(tagInfoMsg));
}else{
}
}

isoDepRef.current=tag;
readerRelay.current=true;
setCardOk(true);
addLog('✅ Card ready',C.c3);
const cardStatusOn={type:'CARD_STATUS',connected:true};
if(rtc.current?.channel?.readyState==='open')rtc.current.send(JSON.stringify(cardStatusOn));
else if(ws.current?.readyState===1)ws.current.send(JSON.stringify(cardStatusOn));

// Keepalive card
keepAliveRef.current=setInterval(async()=>{
if(!readerRelay.current){
clearInterval(keepAliveRef.current);
keepAliveRef.current=null;
return;
}
if(apduBusyRef.current||keepAliveBusyRef.current)return;
keepAliveBusyRef.current=true;
try{
await activeTransceive(hB('0084000004'));
}catch(e){
clearInterval(keepAliveRef.current);
keepAliveRef.current=null;
readerRelay.current=false;
isoDepRef.current=null;
setCardOk(false);
addLog('❌ Card removed',C.c4);
const cardStatusOff={type:'CARD_STATUS',connected:false};
if(rtc.current?.channel?.readyState==='open')rtc.current.send(JSON.stringify(cardStatusOff));
else if(ws.current?.readyState===1)ws.current.send(JSON.stringify(cardStatusOff));
try{await NfcManager.cancelTechnologyRequest();}catch(e){}
if(autoRestartRef.current){
connectingCard.current=false;
setTimeout(()=>connectCard(),100);
}
}finally{
keepAliveBusyRef.current=false;
}
},500);

}catch(e){
const cancelMsg=e?.message||String(e||'');
if(nfcSourceRef.current!=='external'&&(!cancelMsg||/cancel/i.test(cancelMsg))){
  connectingCard.current=false;
  return;
}
await disconnectCard();
if(cancelMsg&&!/cancel/i.test(cancelMsg)){
addLog(`Error: ${cancelMsg}`,C.c4);
if(autoRestartRef.current&&nfcSourceRef.current!=='external'){
connectingCard.current=false;
setTimeout(()=>connectCard(),200);
return;
}
if(nfcSourceRef.current==='external'){
// Sesiune externa esuata: ne oprim. LPCD autonom din firmware
// va anunta 0x06 la urmatorul card apropiat.
connectingCard.current=false;
return;
}
}
}
connectingCard.current=false;
},[addLog,disconnectCard]);

// Stop HCE complet
const stopHce=useCallback(()=>{
if(hceEmitterRef.current){
try{hceEmitterRef.current.remove();}catch(e){}
hceEmitterRef.current=null;
}
const{HceModule}=NativeModules;
if(HceModule){
try{HceModule.setActive(false);}catch(e){}
}
setHceActive(false);
connectingHce.current=false;
addLog('Emulator stopped',C.c2);
},[addLog]);

// Start HCE (Telefon A)
const startHce=useCallback(()=>{
if(connectingHce.current)return;
connectingHce.current=true;

const{HceModule}=NativeModules;
if(!HceModule){
addLog('HCE unavailable',C.c4);
connectingHce.current=false;
return;
}

// Start HCE fără reset complet inutil
if(hceEmitterRef.current){
try{hceEmitterRef.current.remove();}catch(e){}
hceEmitterRef.current=null;
}

try{
HceModule.setActive(true);
const emitter=new NativeEventEmitter(HceModule);
const sub=emitter.addListener('onApduCommand',(event)=>{
const{requestId,apdu,nativeStartMs}=event;

const target=clientsRef.current.find(c=>c.id!==myIdRef.current);
if(ws.current?.readyState===1&&target){
pending.current[requestId]={start:Date.now(),
resolve:(resp)=>{
// DATA LOG: răspunsul real returnat către cititor.
try{HceModule.deliverResponse(requestId,resp);}catch(e){}
saveApduHex('A','B → A',requestId,resp);
addLog('B → A',C.c3);
setStats(p=>({...p,ok:p.ok+1}));
},
reject:()=>{
try{HceModule.deliverResponse(requestId,'6F00');}catch(e){}
setStats(p=>({...p,fail:p.fail+1}));
},
timer:setTimeout(()=>{
try{HceModule.deliverResponse(requestId,'6F00');}catch(e){}
delete pending.current[requestId];
setStats(p=>({...p,fail:p.fail+1}));
addLog('TIMEOUT!',C.c4);
},1500)
};
const relayMsg={type:'APDU_RELAY_REQUEST',targetClientId:target.id,apdu,requestId};
if(rtc.current?.channel?.readyState==='open'){
rtc.current.send(`Q|${requestId}|${apdu}`);
saveApduHex('A','A → B',requestId,apdu);
setStats(p=>({...p,total:p.total+1}));
addLog('A → B',C.c3);
}else{
ws.current.send(JSON.stringify(relayMsg));
saveApduHex('A','A → B',requestId,apdu);
setStats(p=>({...p,total:p.total+1}));
addLog('A → B',C.c2);
}
}else{
try{HceModule.deliverResponse(requestId,'6F00');}catch(e){}
setStats(p=>({...p,total:p.total+1}));
addLog(target?'Server disconnected':'Phone B missing',C.c4);
}
});
hceEmitterRef.current=sub;
setHceActive(true);
connectingHce.current=false;
addLog('✅ Emulator ready',C.c3);
}catch(e){
addLog(`HCE error: ${e.message}`,C.c4);
connectingHce.current=false;
if(autoRestartRef.current)setTimeout(()=>startHce(),1000);
}
},[addLog]);

const toggleHce=useCallback(()=>{
if(hceActive)stopHce();
else startHce();
},[hceActive,startHce,stopHce]);

const toggleCard=useCallback(async()=>{
if(cardOk){
autoRestartRef.current=false;
await disconnectCard();
addLog('Card removed',C.c2);
autoRestartRef.current=true;
}else{
await connectCard();
}
},[cardOk,connectCard,disconnectCard,addLog]);

// WebSocket connect
const connect=useCallback(()=>{
if(ws.current&&ws.current.readyState===1){

return;
}
setSt('connecting');
try{
const s=new WebSocket(SERVER_URL);
ws.current=s;
s.onopen=()=>{
setSt('connected');
setTimeout(()=>pushCardState(),300);

rtc.current?.close();
rtc.current=new WebRTCClient(
  msg=>ws.current?.send(JSON.stringify(msg)),
  async data=>{
    try{
      let m;
      if(typeof data==='string'&&data.startsWith('Q|')){
        const parts=data.split('|');
        m={type:'APDU_RELAY_REQUEST',requestId:parts[1],apdu:parts.slice(2).join('|')};
      }else if(typeof data==='string'&&data.startsWith('S|')){
        const parts=data.split('|');
        m={type:'APDU_RELAY_RESPONSE',requestId:parts[1],apdu:parts.slice(2).join('|')};
      }else{
        m=JSON.parse(data);
      }
      if(m.type==='APDU_RELAY_REQUEST'){
        const apduReqKey=m.requestId;
        if(apduReqKey&&processedApduRef.current[apduReqKey]){
          
        }else{
        if(apduReqKey){
          processedApduRef.current[apduReqKey]=true;
          setTimeout(()=>{delete processedApduRef.current[apduReqKey];},5000);
        }
                if(modeRef.current==='B'&&readerRelay.current&&isoDepRef.current){
          try{
            apduBusyRef.current=true;
            const resp=await activeTransceive(hB(m.apdu||''));
            const respHex=bH(resp);
const response={type:'APDU_RELAY_RESPONSE',requestId:m.requestId,apdu:respHex};
            if(rtc.current?.channel?.readyState==='open')rtc.current.send(`S|${m.requestId}|${respHex}`);
            else ws.current?.send(JSON.stringify(response));
            saveApduHex('B','A → B',m.requestId,m.apdu);
            saveApduHex('B','B → A',m.requestId,respHex);
            addLog('A → B',C.c2);
            addLog('B → A',C.c3);
          }catch(e){
            const response={type:'APDU_RELAY_RESPONSE',requestId:m.requestId,apdu:'6F00'};
            if(rtc.current?.channel?.readyState==='open')rtc.current.send(`S|${m.requestId}|6F00`);
            else ws.current?.send(JSON.stringify(response));
            saveApduHex('B','A → B',m.requestId,m.apdu);
            addLog(`Card error: ${e.message}`,C.c4);
            await disconnectCard();
            // Repornire automata doar pe antena interna; pe extern
            // recuperarea vine din evenimentele 0x06 / 0x0B.
            if(autoRestartRef.current&&nfcSourceRef.current!=='external')setTimeout(()=>connectCard(),100);
          }finally{
            apduBusyRef.current=false;
          }
        }
        }
      }

      if(m.type==='NFC_TAG_READ'){
        if(modeRef.current==='A'){
          
                  }
      }

      if(m.type==='CARD_STATUS'){
        if(modeRef.current==='A'){
          setRemoteCardOk(!!m.connected);
          addLog(m.connected?'🟢 Phone B card connected':'🔴 Phone B card disconnected',m.connected?C.c3:C.c4);
        }
      }

      if(m.type==='APDU_RELAY_RESPONSE'){
        addLog('B → A',C.c3);
        const p=pending.current[m.requestId];
        if(p){clearTimeout(p.timer);p.resolve(m.apdu);delete pending.current[m.requestId];}
      }

      if(m.type==='APDU_RELAY_ERROR'){
        const p=pending.current[m.requestId];
        if(p){clearTimeout(p.timer);p.reject();delete pending.current[m.requestId];}
      }

    }catch(err){
      addLog('WebRTC data error',C.c4);
    }
  },
  status=>{
    if(status==='WEBRTC_OPEN'){
      if(rtc.current?.fullResetTimer){
        clearTimeout(rtc.current.fullResetTimer);
        rtc.current.fullResetTimer=null;
      }
      addLog('🟢 WebRTC connected',C.c3);
    }
    else if(status==='WEBRTC_CLOSED')addLog('🔴 WebRTC disconnected',C.c4);
    if(status==='ICE_CONNECTED'||status==='ICE_COMPLETED'){
      if(rtc.current?.fullResetTimer){
        clearTimeout(rtc.current.fullResetTimer);
        rtc.current.fullResetTimer=null;
      }
    }
    else if(status==='ICE_FAILED'&&modeRef.current==='B'){
      if(ws.current?.readyState===1)
        ws.current.send(JSON.stringify({type:'ice_restart_request'}));
    }
    else if(status==='ICE_DISCONNECTED'&&modeRef.current==='B'){
      setTimeout(()=>{
        if(rtc.current?.pc?.iceConnectionState==='disconnected'&&ws.current?.readyState===1)
          ws.current.send(JSON.stringify({type:'ice_restart_request'}));
      },5000);
    }
    if(status==='ICE_FAILED'||status==='ICE_DISCONNECTED'){
      if(modeRef.current==='A'){
        const oldRtc=rtc.current;
        if(oldRtc && !oldRtc.fullResetTimer){
          oldRtc.fullResetTimer=setTimeout(()=>{
            oldRtc.fullResetTimer=null;
            if(rtc.current!==oldRtc || ws.current?.readyState!==1) return;
            const state=oldRtc.pc?.iceConnectionState;
            if(state==='failed'||state==='disconnected'){
              rtc.current=oldRtc.createFreshConnection();
              rtc.current.createFullResetOffer();
            }
          },15000);
        }
      }
      if(modeRef.current==='B'){
        const oldRtc=rtc.current;
        if(oldRtc && !oldRtc.fullResetTimer){
          oldRtc.fullResetTimer=setTimeout(()=>{
          oldRtc.fullResetTimer=null;
          if(rtc.current!==oldRtc || ws.current?.readyState!==1) return;
          const state=oldRtc?.pc?.iceConnectionState;
          if(state==='failed'||state==='disconnected')
            ws.current.send(JSON.stringify({type:'webrtc_full_reset_request'}));
          },15000);
        }
      }
    }
    else if(status==='WEBRTC_CHANNEL_RECEIVED'){}
    else {}
  },
  pushCardState
);
const r=modeRef.current==='A'?'emulator':'reader';
s.send(JSON.stringify({type:'REGISTER',role:r,info:{device:`NFC Tuneless ${modeRef.current}`}}));
s.send(JSON.stringify({type:'GET_CLIENTS'}));
addLog('✅ Server connected',C.c3);
if(Platform.OS==='android'){
const{HceModule}=NativeModules;
HceModule?.startForegroundService&&HceModule.startForegroundService();
}
if(modeRef.current==='A'){
setTimeout(()=>startHce(),200);
setTimeout(()=>{if(ws.current===s&&s.readyState===1)rtc.current?.createOffer();},500);
}
else if(modeRef.current==='B')setTimeout(()=>connectCard(),200);
};
s.onclose=()=>{
if(ws.current!==s)return;
rtc.current?.close();
rtc.current=null;
setSt('disconnected');ws.current=null;
addLog('Server disconnected',C.c4);
if(autoRestartRef.current)setTimeout(()=>connect(),3000);
};
s.onerror=()=>{
if(ws.current!==s)return;
setSt('disconnected');
};
s.onmessage=(e)=>{
try{
const m=JSON.parse(e.data);
switch(m.type){
case 'webrtc_full_reset_request':
if(modeRef.current==='A' && rtc.current) {
  rtc.current=rtc.current.createFreshConnection();
  rtc.current.createFullResetOffer();
}
break;
case 'ice_restart_request':
if(modeRef.current==='A')rtc.current?.restartIce();
break;
case 'offer':
if(modeRef.current==='B' && rtc.current &&
   (m.fullReset || (m.sessionId && rtc.current.sessionId &&
                    m.sessionId!==rtc.current.sessionId)))
  rtc.current=rtc.current.createFreshConnection();
rtc.current?.handleOffer(m.offer, m.sessionId);
break;
case 'answer':
if(m.sessionId && rtc.current?.sessionId !== m.sessionId) break;
rtc.current?.handleAnswer(m.answer);
break;
case 'ice':
if(!rtc.current) break;
if(m.sessionId && rtc.current.sessionId !== m.sessionId){
  if(modeRef.current==='B')
    rtc.current.pendingIce.push({candidate:m.candidate,sessionId:m.sessionId});
  break;
}
rtc.current.handleIce(m.candidate);
break;
case 'CONNECTED':setMyId(m.clientId);myIdRef.current=m.clientId;break;
case 'SERVER_STATE':case 'CLIENTS_LIST':
const f=(m.clients||[]).filter(c=>c.id!==myIdRef.current);
setClients(f);clientsRef.current=f;
break;
case 'NFC_TAG_READ':
if(modeRef.current==='A'){

}
break;
case 'CARD_STATUS':
if(modeRef.current==='A'){
setRemoteCardOk(!!m.connected);
addLog(m.connected?'🟢 Phone B card connected':'🔴 Phone B card disconnected',m.connected?C.c3:C.c4);
}
break;
case 'APDU_COMMAND':
var apduReqKey=m.requestId;
if(apduReqKey&&processedApduRef.current[apduReqKey]){

break;
}
if(apduReqKey){
processedApduRef.current[apduReqKey]=true;
setTimeout(()=>{delete processedApduRef.current[apduReqKey];},5000);
}
if(modeRef.current==='B'&&readerRelay.current&&isoDepRef.current){
(async()=>{
try{
apduBusyRef.current=true;
const resp=await activeTransceive(hB(m.apdu||''));
const respHex=bH(resp);
ws.current?.send(JSON.stringify({type:'APDU_RELAY_RESPONSE',requestId:m.requestId,apdu:respHex}));
saveApduHex('B','A → B',m.requestId,m.apdu);
saveApduHex('B','B → A',m.requestId,respHex);
addLog('A → B',C.c2);
addLog('B → A',C.c3);
}catch(e){
ws.current?.send(JSON.stringify({type:'APDU_RELAY_RESPONSE',requestId:m.requestId,apdu:'6F00'}));
saveApduHex('B','A → B',m.requestId,m.apdu);
addLog(`Card error: ${e.message}`,C.c4);
await disconnectCard();

// Repornire automata doar pe antena interna; pe extern
// recuperarea vine din evenimentele 0x06 / 0x0B.
if(autoRestartRef.current&&nfcSourceRef.current!=='external')setTimeout(()=>connectCard(),100);
}finally{
apduBusyRef.current=false;
}
})();
}
break;
case 'APDU_RELAY_RESPONSE':{
const p=pending.current[m.requestId];
if(p){clearTimeout(p.timer);p.resolve(m.apdu);delete pending.current[m.requestId];}
break;
}
case 'APDU_RELAY_ERROR':{
const p=pending.current[m.requestId];
if(p){clearTimeout(p.timer);p.reject();delete pending.current[m.requestId];}
break;
}
}
}catch{}
};
}catch{setSt('disconnected');}
},[addLog,startHce,connectCard,disconnectCard]);

useEffect(()=>{
const sub=AppState.addEventListener('change',(state)=>{
if(state==='active'&&(!ws.current||ws.current.readyState!==1)){
setTimeout(()=>connect(),1000);
}
});
return()=>sub.remove();
},[connect]);

useEffect(()=>{
const t=setInterval(()=>{
if(ws.current?.readyState===1)ws.current.send(JSON.stringify({type:'PING'}));
},10000);
return()=>clearInterval(t);
},[]);

useEffect(()=>{
if(mode){
autoRestartRef.current=true;
setTimeout(()=>connect(),500);
}
},[mode]);

const stC=st==='connected'?C.c3:st==='connecting'?'#FFBE00':C.c4;
const otherConnected=clients.length>0;

if(activated===false){
return(
<SafeAreaView style={s.root}>
<StatusBar barStyle="light-content" backgroundColor={C.bg1}/>
<View style={s.center}>
<Text style={s.title}>NFC Lab</Text>
<Text style={s.subtitle}>ACTIVARE NECESARĂ</Text>

<TextInput
style={s.activationInput}
value={activationCode}
onChangeText={t=>{setActivationCode(t);setActivationError('');}}
placeholder="COD ACTIVARE"
placeholderTextColor={C.t3}
secureTextEntry
autoCapitalize="none"
/>

<TouchableOpacity
style={s.activationBtn}
onPress={async()=>{
const hash=sha256(activationCode);
if(hash===ACTIVATION_HASH){
await FileSystem.writeAsStringAsync(ACTIVATION_FILE,'activated');
setActivated(true);
setActivationCode('');
setActivationError('');
}else{
setActivationError('COD INCORECT');
}
}}>
<Text style={s.activationBtnTxt}>ACTIVEAZĂ</Text>
</TouchableOpacity>

{!!activationError&&(
<Text style={s.activationError}>{activationError}</Text>
)}
</View>
</SafeAreaView>
);
}

if(!mode){
return(
<SafeAreaView style={s.root}>
<StatusBar barStyle="light-content" backgroundColor={C.bg1}/>
<View style={s.center}>
<TouchableOpacity style={[s.roleCard,{borderColor:C.c1}]} onPress={()=>{setMode('A');try{AsyncStorage.setItem('role','A');}catch(e){}}}>
<Text style={[s.roleTitle,{color:C.c1}]}>A</Text>
</TouchableOpacity>
<TouchableOpacity style={[s.roleCard,{borderColor:C.c3,marginTop:20}]} onPress={()=>{setMode('B');try{AsyncStorage.setItem('role','B');}catch(e){}}}>
<Text style={[s.roleTitle,{color:C.c3}]}>B</Text>
</TouchableOpacity>
</View>
</SafeAreaView>
);
}

return(
<SafeAreaView style={s.root}>
<StatusBar barStyle="light-content" backgroundColor={C.bg1}/>
<View style={s.header}>
<View>
<Text style={s.title2}>{mode}</Text>
<Text style={[s.stText,{color:stC}]}>{st==='connected'?'CONECTAT':st==='connecting'?'CONECTARE...':'DECONECTAT'}</Text>
</View>
<View style={s.statsBox}>
<Text style={[s.statN,{color:C.c3}]}>{stats.ok}</Text>
<Text style={s.statL}>OK</Text>
<Text style={[s.statN,{color:C.c4,marginLeft:12}]}>{stats.fail}</Text>
<Text style={s.statL}>ERR</Text>
</View>
</View>
<View style={s.statusBar}>
<View style={[s.statusDot,{backgroundColor:st==='connected'?C.c3:C.c4}]}/>
<Text style={[s.statusTxt,{color:st==='connected'?C.c3:C.c4}]}>SERVER</Text>
<View style={{width:1,height:16,backgroundColor:C.b1,marginHorizontal:12}}/>
<View style={[s.statusDot,{backgroundColor:nfcOk?C.c3:C.c4}]}/>
<Text style={[s.statusTxt,{color:nfcOk?C.c3:C.c4}]}>NFC</Text>
<View style={{width:1,height:16,backgroundColor:C.b1,marginHorizontal:12}}/>
<View style={[s.statusDot,{backgroundColor:otherConnected?C.c3:C.c4}]}/>
<Text style={[s.statusTxt,{color:otherConnected?C.c3:C.c4}]}>{mode==='A'?'B':'A'} {otherConnected?'✅':'❌'}</Text>
</View>
{mode==='A'&&(
<View style={[s.statusBar,{justifyContent:'center',paddingVertical:8}]}>
<View style={[s.statusDot,{width:16,height:16,borderRadius:8,marginRight:8,backgroundColor:remoteCardOk?C.c3:C.c4}]}/>
<Text style={[s.statusTxt,{fontSize:18,color:remoteCardOk?C.c3:C.c4}]}>{remoteCardOk?'CARD B ✅':'CARD B ❌'}</Text>
</View>) }
{mode==='B'&&(
  <View style={[
    s.statusBar,
    {justifyContent:'center',paddingVertical:10}
  ]}>
    <Text style={[
      s.statusTxt,
      {
        fontSize:14,
        color:bc832Connection==='Conectat'
          ? C.c3
          : bc832Connection.includes('...')
            ? '#FFB020'
            : C.c4
      }
    ]}>
      {'BLUETOOTH: '+bc832Connection.toUpperCase()}
    </Text>
  </View>
)}
{mode==='B'&&(
  <View style={{
    display:bc832Open?'flex':'none',
    position:'absolute',
    top:0,bottom:0,left:0,right:0,
    zIndex:110,
    backgroundColor:C.bg0
  }}>
    <BC832Diagnostic
      nfcSource={nfcSource}
      onNfcSourceChange={async(v)=>{
        // Curatam sursa veche inainte de a schimba adevarul despre sursa,
        // ca disconnectCard() sa vada cine detine efectiv cardul.
        await disconnectCard(false);
        nfcSourceRef.current=v;
        setNfcSource(v);
        if(v==='external'){
          ensureBc832Foreground();
          if(!bc832DeviceRef.current){
            addLog('BC832 neconectat: conecteaza Bluetooth',C.c4);
            return;
          }
        }
        connectCard();
      }}
      onClose={()=>setBc832Open(false)}
      onConnectionChange={(v)=>{setBc832Connection(v);
      // Oprim monitorul doar la deconectare reala; starile de
      // progres se termina cu "..." si nu trebuie sa-l distruga.
      if(v!=="Conectat"&&v.indexOf("...")<0){stopBc832Monitor();bc832SinkRef.current=null;}}}
      onReaderStatusChange={setBc832ReaderStatus}
      onDeviceReady={onBc832DeviceReady}
    />
  </View>
)}
{dataLogOpen&&(
  <View style={{
    position:'absolute',top:0,bottom:0,left:0,right:0,
    zIndex:100,backgroundColor:C.bg0
  }}>
    <DataLogScreen onClose={()=>setDataLogOpen(false)}/>
  </View>
)}
<ScrollView contentContainerStyle={s.pg}>
<View style={[s.statusCard,{borderColor:mode==='A'?(hceActive?C.c3:C.c4):((cardOk||bc832CardDetected)?C.c3:C.t3)}]}>
<Text style={s.statusIcon}>{mode==='A'?(hceActive?'✅':'⏳'):((cardOk||bc832CardDetected)?'✅':'⏳')}</Text>
<Text style={[s.statusMain,{color:mode==='A'?(hceActive?C.c3:C.t2):((cardOk||bc832CardDetected)?C.c3:C.t2)}]}>
{mode==='A'?(hceActive?'EMULATOR ACTIV':'PORNIRE...'):((cardOk||bc832CardDetected)?'CARD CONECTAT':'AȘTEAPTĂ CARD...')}
</Text>
<Text style={s.statusSub}>
{mode==='A'?(hceActive?'Apropie de Cititor':'Se configurează...'):(cardOk?'Relay activ - nu mișca cardul':bc832CardDetected?'Card detectat prin Bluetooth':(nfcSource==='external'?'Apropie cardul de BC832':'Apropie cardul de telefon'))}
</Text>
</View>
<TouchableOpacity
style={[s.manualBtn,{borderColor:mode==='A'?(hceActive?C.c4:C.c1):(cardOk?C.c4:C.c3)}]}
onPress={mode==='A'?toggleHce:toggleCard}
disabled={st!=='connected'}>
<Text style={[s.manualBtnTxt,{color:mode==='A'?(hceActive?C.c4:C.c1):(cardOk?C.c4:C.c3)}]}>
{mode==='A'?(hceActive?'⏹ OPREȘTE':'▶ PORNEȘTE MANUAL'):(cardOk?'DECONECTEAZĂ':'CONECTEAZĂ MANUAL')}
</Text>
</TouchableOpacity>
{!otherConnected&&(
<View style={s.warning}>
<Text style={s.warningTxt}>⚠️ {mode==='A'?'B':'A'} – DECONECTAT</Text>
</View>
)}
<View style={s.logCard}>
<View style={s.logHeader}>
<Text style={s.lbl}>LOG</Text>
<TouchableOpacity onPress={()=>setLogs([])}>
<Text style={{fontFamily:'monospace',fontSize:10,color:C.c4}}>CLEAR</Text>
</TouchableOpacity>
</View>
<View style={s.logBox}>
{logs.length===0?<Text style={s.empty}>Nicio activitate</Text>:logs.slice(0,30).map((l,i)=>(
<Text key={i} style={[s.logRow,{color:l.color},/Phone B card (connected|disconnected)/i.test(l.msg)&&{fontSize:20,lineHeight:28}]}>{fT(l.ts)} {l.msg}</Text>
))}
</View>
</View>
{mode==='B'&&(
  <TouchableOpacity
    style={[s.manualBtn,{borderColor:C.c5,marginTop:14}]}
    onPress={()=>setBc832Open(true)}
  >
    <Text style={[s.manualBtnTxt,{color:C.c5}]}>
      BC832 — BLUETOOTH
    </Text>
  </TouchableOpacity>
)}
<TouchableOpacity
  style={[s.manualBtn,{borderColor:C.c1,marginTop:14}]}
  onPress={()=>setDataLogOpen(true)}
>
  <Text style={[s.manualBtnTxt,{color:C.c1}]}>▣ DATA LOG</Text>
</TouchableOpacity>
<TouchableOpacity style={s.changeRole} onPress={async()=>{
autoRestartRef.current=false;
stopHce();
await disconnectCard();
if(ws.current){ws.current.close();ws.current=null;}
setSt('disconnected');
setMode(null);
}}>
<Text style={{fontFamily:'monospace',fontSize:10,color:C.t3}}>← SCHIMBĂ ROLUL</Text>
</TouchableOpacity>
</ScrollView>
</SafeAreaView>
);
}

const s=StyleSheet.create({
root:{flex:1,backgroundColor:C.bg0},
center:{flex:1,alignItems:'center',justifyContent:'center',padding:24},
title:{fontFamily:'monospace',fontSize:22,color:C.c1,letterSpacing:4,fontWeight:'bold',marginBottom:8},
subtitle:{fontFamily:'monospace',fontSize:12,color:C.t3,marginBottom:40,letterSpacing:1},
roleCard:{borderWidth:2,borderRadius:16,padding:24,width:'100%',alignItems:'center',backgroundColor:C.bg2},
roleIcon:{fontSize:48,marginBottom:8},
roleTitle:{fontFamily:'monospace',fontSize:18,fontWeight:'bold',letterSpacing:3,marginBottom:4},
roleDesc:{fontFamily:'monospace',fontSize:12,color:C.t2,marginBottom:2},
roleDesc2:{fontFamily:'monospace',fontSize:11,color:C.t3},
header:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',backgroundColor:C.bg1,padding:14,borderBottomWidth:1,borderBottomColor:C.b1},
title2:{fontFamily:'monospace',fontSize:18,color:C.c1,letterSpacing:3,fontWeight:'bold'},
stText:{fontFamily:'monospace',fontSize:11,marginTop:2},
statsBox:{flexDirection:'row',alignItems:'center'},
statN:{fontFamily:'monospace',fontSize:22,fontWeight:'bold'},
statL:{fontFamily:'monospace',fontSize:8,color:C.t3,marginLeft:2},
statusBar:{flexDirection:'row',alignItems:'center',backgroundColor:C.bg2,padding:10,paddingHorizontal:16,borderBottomWidth:1,borderBottomColor:C.b1},
statusDot:{width:8,height:8,borderRadius:4,marginRight:4},
statusTxt:{fontFamily:'monospace',fontSize:9,letterSpacing:1},
pg:{padding:16,paddingBottom:40},
statusCard:{borderWidth:2,borderRadius:12,padding:24,alignItems:'center',marginBottom:12,backgroundColor:C.bg2},
statusIcon:{fontSize:48,marginBottom:8},
statusMain:{fontFamily:'monospace',fontSize:16,fontWeight:'bold',letterSpacing:2,marginBottom:4,textAlign:'center'},
statusSub:{fontFamily:'monospace',fontSize:11,color:C.t3,textAlign:'center'},
manualBtn:{borderWidth:1,borderRadius:8,padding:12,alignItems:'center',marginBottom:12},
manualBtnTxt:{fontFamily:'monospace',fontSize:12,letterSpacing:1},
warning:{backgroundColor:'rgba(255,190,0,0.1)',borderWidth:1,borderColor:'#FFBE00',borderRadius:6,padding:10,marginBottom:12,alignItems:'center'},
warningTxt:{fontFamily:'monospace',fontSize:11,color:'#FFBE00'},
logCard:{backgroundColor:C.bg2,borderWidth:1,borderColor:C.b1,borderRadius:8,padding:12},
logHeader:{flexDirection:'row',justifyContent:'space-between',marginBottom:8},
lbl:{fontFamily:'monospace',fontSize:9,letterSpacing:2,color:C.t3,textTransform:'uppercase'},
logBox:{backgroundColor:C.bg0,padding:8,borderRadius:4,maxHeight:250},
logRow:{fontFamily:'monospace',fontSize:10,lineHeight:18},
empty:{fontFamily:'monospace',fontSize:11,color:C.t3,textAlign:'center',padding:12},
changeRole:{alignItems:'center',marginTop:16,padding:10},
activationInput:{width:'100%',borderWidth:1,borderColor:C.c1,borderRadius:8,padding:14,color:C.t1,fontFamily:'monospace',fontSize:16,marginBottom:14,backgroundColor:C.bg2},
activationBtn:{width:'100%',borderWidth:1,borderColor:C.c3,borderRadius:8,padding:14,alignItems:'center',backgroundColor:C.bg2},
activationBtnTxt:{fontFamily:'monospace',fontSize:14,color:C.c3,fontWeight:'bold',letterSpacing:2},
activationError:{fontFamily:'monospace',fontSize:12,color:C.c4,marginTop:14},
});
