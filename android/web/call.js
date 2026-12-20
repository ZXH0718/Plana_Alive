// On-device voice input: composer dictation and the "和普拉娜通话" call sheet.
// Recognition runs in Android (Vosk); this module only drives the UI and the chat turn.
export function createVoice({$,native,status,player,getSettings,sendText,cancelTurn,showComposer,diagnostic}){
  const callLog=$('call-log');
  const volumeKey='callVolume';
  let callVolume=100;
  try{const raw=localStorage.getItem(volumeKey);const saved=raw===null||raw===''?NaN:Number(raw);if(Number.isFinite(saved)&&saved>=0&&saved<=100)callVolume=saved;}catch{}
  const asr={mode:null,active:false,stopping:false,base:'',hintShown:false};
  const call={active:false,minimized:false,muted:false,busy:false,pending:'',consumed:0,startedAt:0};
  let pendingMic=null;

  const parse=()=>{try{return JSON.parse(native?.asrPoll?.()||'null');}catch{return null;}};
  const hasAsr=()=>Boolean(native?.asrStart);
  const formatTime=ms=>{const total=Math.max(0,Math.floor(ms/1000));return String(Math.floor(total/60)).padStart(2,'0')+':'+String(total%60).padStart(2,'0');};
  const setCallState=text=>{const el=$('call-state');if(el)el.textContent=text;};
  function appendCall(who,text){
    const p=document.createElement('p');p.textContent=(who==='普拉娜'?'普拉娜：':who==='老师'?'老师：':'')+text;
    callLog.append(p);while(callLog.children.length>6)callLog.firstElementChild.remove();callLog.scrollTop=callLog.scrollHeight;
  }
  function resetAsr(){
    asr.active=false;asr.stopping=false;asr.mode=null;
    const button=$('dictate');if(button){button.classList.remove('listening');button.setAttribute('aria-pressed','false');}
  }
  function ensurePermission(action){
    pendingMic=action;
    if(native?.asrPermission?.()){startMic(action);return;}
    native?.asrRequest?.();
  }
  function startMic(action){
    if(!hasAsr()){status('当前版本不支持语音识别');return;}
    if(action==='dictation')beginDictation();else if(action==='call')beginListening();
  }
  window.mobileMicrophone=granted=>{
    const action=pendingMic;pendingMic=null;if(!action)return;
    if(granted){startMic(action);return;}
    if(action==='call'&&call.active){endCall('未获麦克风权限，无法使用语音识别。');return;}
    status('未获麦克风权限，无法使用语音识别。');
  };

  // ---- composer dictation ----
  function beginDictation(){
    if(asr.active)return;
    asr.mode='dictation';asr.active=true;asr.stopping=false;asr.base=$('message').value;
    showComposer(true);
    native.asrStart();
    const button=$('dictate');button.classList.add('listening');button.setAttribute('aria-pressed','true');
    if(!asr.hintShown){asr.hintShown=true;status('本机离线语音识别，录音不会上传 · 再点麦克风结束');}
    diagnostic?.('dictation_start');
  }
  function stopDictation(){
    if(!asr.active||asr.mode!=='dictation')return;
    asr.stopping=true;native.asrStop();status('正在识别…');
  }
  function cancelDictation(){
    if(asr.mode==='dictation'&&asr.active){try{native?.asrCancel?.();}catch{}}
    if(asr.mode==='dictation')resetAsr();
  }
  function toggleDictation(){
    if(asr.mode==='dictation'&&asr.active){stopDictation();return;}
    if(call.active){status('通话中请直接说话');return;}
    if(!hasAsr()){status('当前版本不支持语音识别');return;}
    showComposer(true);
    ensurePermission('dictation');
  }
  function finishDictation(info){
    const text=(asr.base+(info.utterance||'')).slice(0,200);
    const message=$('message');message.value=text;message.dispatchEvent(new Event('input',{bubbles:true}));
    showComposer(true);message.focus();
    status(info.utterance?'已转写到输入框，可修改后发送':'没有听清，请再试一次');
  }
  function tickDictation(info){
    if(info.state==='loading'){status('正在准备本机语音识别…');return;}
    if(info.state==='denied'){status(info.error||'未获麦克风权限');resetAsr();return;}
    if(info.state==='error'){status('语音识别失败：'+(info.error||'未知错误'));resetAsr();return;}
    if(info.state==='recording'){
      if(info.duration>60000){stopDictation();return;}
      status('正在聆听'+(info.partial?'：'+info.partial:'…'));
      return;
    }
    if(info.state==='done'||info.state==='idle'){const text=info.utterance||'';resetAsr();finishDictation({utterance:text});}
  }

  // ---- call sheet ----
  function openCall(){
    if(call.active){restoreCall();return;}
    if(!hasAsr()){status('当前版本不支持语音识别');return;}
    let seen=false;try{seen=localStorage.getItem('callIntroSeen')==='1';}catch{}
    if(seen){beginCall();return;}
    $('call-intro').showModal();
  }
  function beginCall(){
    if(call.active)return;
    call.active=true;call.minimized=false;call.muted=false;call.busy=false;call.pending='';call.startedAt=Date.now();
    $('call').hidden=false;$('call-mini').hidden=true;
    $('call-mute').textContent='静音';$('call-mute').setAttribute('aria-pressed','false');
    $('call-volume').value=String(callVolume);player.volume=callVolume/100;
    callLog.replaceChildren();appendCall('','本机离线语音识别已启动，录音不会上传。');
    setCallState('正在准备本机语音识别…');$('call-time').textContent='00:00';
    showComposer(false);diagnostic?.('call_start');
    ensurePermission('call');
  }
  function beginListening(){
    if(!call.active)return;
    asr.mode='call';asr.active=true;asr.stopping=false;
    call.consumed=0;call.pending='';
    native.asrStart();setCallState('正在准备本机语音识别…');
  }
  function sendTurn(text){
    const clean=String(text||'').trim();if(!clean||!call.active)return;
    call.pending='';call.busy=true;
    appendCall('老师',clean);setCallState('正在思考…');
    Promise.resolve(sendText(clean)).then(ok=>{
      call.busy=false;if(!call.active)return;
      if(ok===false){setCallState('发送失败 · 请检查聊天接口');appendCall('','发送失败 · 请检查聊天接口');return;}
      if(call.pending&&!call.muted){const next=call.pending;call.pending='';sendTurn(next);}
      else{call.pending='';setCallState(call.muted?'已静音 · 不会发送你说的话':'正在聆听…');}
    }).catch(error=>{call.busy=false;setCallState('发送失败：'+(error?.message||error));});
  }
  function tickCall(info){
    $('call-time').textContent=formatTime(Date.now()-call.startedAt);
    if(info.state==='loading'){setCallState('正在准备本机语音识别…');return;}
    if(info.state==='denied'){endCall(info.error||'未获麦克风权限');return;}
    if(info.state==='error'){endCall('语音识别失败：'+(info.error||'未知错误'));return;}
    if(info.state==='done'||info.state==='idle'){if(call.active&&asr.active&&!asr.stopping){native.asrStart();}return;}
    if(info.state!=='recording')return;
    const utter=info.utterance||'';
    if(utter.length>call.consumed){
      const chunk=utter.slice(call.consumed);call.consumed=utter.length;
      if(call.muted)return;
      if(call.busy){call.pending+=chunk;setCallState('正在等普拉娜说完…');}
      else sendTurn(chunk);
      return;
    }
    if(call.muted)setCallState('已静音 · 不会发送你说的话');
    else if(call.busy)setCallState('普拉娜正在说话…');
    else setCallState('正在聆听'+(info.partial?'：'+info.partial:'…'));
  }
  function toggleMute(){
    if(!call.active)return;
    call.muted=!call.muted;
    $('call-mute').textContent=call.muted?'取消静音':'静音';
    $('call-mute').setAttribute('aria-pressed',String(call.muted));
    if(call.muted)call.pending='';
    setCallState(call.muted?'已静音 · 不会发送你说的话':'正在聆听…');
  }
  function interruptCall(){
    if(!call.active)return;
    call.busy=false;call.pending='';cancelTurn();setCallState('已打断 · 正在聆听…');
  }
  function minimizeCall(){
    if(!call.active)return;
    call.minimized=!call.minimized;
    $('call').hidden=call.minimized;$('call-mini').hidden=!call.minimized;
    $('call-mini').textContent=call.minimized?'通话中 · '+formatTime(Date.now()-call.startedAt)+' · 点击展开':'通话中';
  }
  function restoreCall(){
    if(!call.active||!call.minimized)return;
    call.minimized=false;$('call').hidden=false;$('call-mini').hidden=true;
  }
  function endCall(reason){
    if(!call.active){resetAsr();return;}
    call.active=false;call.minimized=false;call.busy=false;call.pending='';call.muted=false;
    try{native?.asrCancel?.();}catch{}
    resetAsr();cancelTurn();player.volume=1;
    $('call').hidden=true;$('call-mini').hidden=true;
    status(reason||'通话已结束');diagnostic?.('call_end');
  }
  function setCallVolume(value){
    callVolume=Math.max(0,Math.min(100,Number(value)||0));
    try{localStorage.setItem(volumeKey,String(callVolume));}catch{}
    $('call-volume').value=String(callVolume);
    if(call.active)player.volume=callVolume/100;
  }
  function onReply(user,reply){
    if(!call.active)return;
    if(user!=='（普拉娜主动问话）')appendCall('普拉娜',reply);
  }
  function suspend(){
    if(pendingMic)return; // only the system microphone dialog is in front
    if(call.active)endCall('通话已暂停');
    if(asr.mode==='dictation'){try{native?.asrCancel?.();}catch{}resetAsr();}
  }

  function tick(){
    if(!asr.active)return;
    const info=parse();if(!info)return;
    if(asr.mode==='dictation')tickDictation(info);else if(asr.mode==='call')tickCall(info);
  }
  setInterval(tick,80);

  function install(){
    $('dictate').onclick=toggleDictation;
    $('call-open').onclick=openCall;
    $('call-minimize').onclick=minimizeCall;$('call-mini').onclick=minimizeCall;
    $('call-mute').onclick=toggleMute;$('call-interrupt').onclick=interruptCall;
    $('call-hangup').onclick=()=>endCall();
    $('call-volume').oninput=event=>setCallVolume(event.target.value);
    $('call-intro-cancel').onclick=()=>$('call-intro').close();
    $('call-intro-start').onclick=()=>{try{localStorage.setItem('callIntroSeen','1');}catch{}$('call-intro').close();beginCall();};
  }
  return {install,toggleDictation,stopDictation,cancelDictation,openCall,beginCall,endCall,toggleMute,interruptCall,minimizeCall,setCallVolume,suspend,onReply,get active(){return call.active;},get listening(){return asr.active;}};
}
