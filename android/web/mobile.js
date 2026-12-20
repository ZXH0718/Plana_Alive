import {PlaybackRecovery} from './playback-recovery.js';
import {PresenterRenderer} from './shared/renderer.js';
import {Conversation,startPlayback} from './shared/conversation.js';
import {AudioDriver} from './shared/audio.js';
import {ReplyLifetime} from './shared/reply-lifetime.js';
import {SpeechMouth} from './shared/speech-performance.js';
import {emotionPatch} from './shared/emotions.js';
import './shared/proactive-controller.js';
import {normalizeSettings} from './settings.js';
import {createChatChannel} from './chat-channel.js';
import {createMobileAgent} from './mobile-agent.js';
import {createReminders,parseReminder,reminderLabel} from './reminders.js';
import {createExtras} from './extras.js';
import {createVoice} from './call.js';
const $=id=>document.getElementById(id),native=window.Android,player=$('audio');
const channelValue=name=>$(name)?.value||'cloud';
const setChannel=(name,value)=>{const select=$(name);if(select)select.value=value||'cloud';refreshPickers();};
let state,catalog,renderer,conversation,lifetime,audio,objectURL,busy=false,connected=false,sequence=0,isOverlay=false,paused=false,feedbackId,sendEpoch=0,sendFailed=false;
const pending=new Map();
let settings=normalizeSettings();
try{settings=normalizeSettings(JSON.parse(localStorage.getItem('settings')));}catch{}
let apiConfig={channel:'cloud'},visionConfig={channel:'cloud'},speechConfig={channel:'cloud'},agent,proactive,activeProactive=false,backgrounded=false,observation=null,lastSample=0,resumeWaiters=[],savingApi=false,extras,reminders;
let promptPromise,recovery,subtitleClear,voice;
const channel=createChatChannel({network,config:()=>apiConfig,prompt:()=>promptPromise??=fetch('/shared/plana-prompt.json').then(r=>r.json()).then(v=>v.systemPrompt)});
const command=(name,data={})=>native?.command(name,JSON.stringify(data));
const diagnostic=(event,details={})=>{try{native?.log?.(event,JSON.stringify(details));}catch{}};
window.addEventListener('error',event=>diagnostic('web_error',{errorType:event.error?.name||'Error',line:Math.max(0,event.lineno||0)}));
window.addEventListener('unhandledrejection',event=>diagnostic('web_rejection',{errorType:event.reason?.name||'Error'}));
function status(text){$('status').textContent=text;}
function network(route,body,signal){
  if(!native)return Promise.reject(Error('请在 Android 应用中打开'));
  signal?.throwIfAborted();const id='mobile-'+(++sequence);
  return new Promise((resolve,reject)=>{
    const abort=()=>{native.cancel(id);settle(null,new DOMException('已停止','AbortError'));};
    const timeout=setTimeout(()=>{native.cancel(id);settle(null,Error('云端响应超时，请重试'));},100000);
    const settle=(value,error)=>{clearTimeout(timeout);signal?.removeEventListener('abort',abort);pending.delete(id);error?reject(error):resolve(value);};
    pending.set(id,settle);signal?.addEventListener('abort',abort,{once:true});
    try{native.request(id,route,body===undefined?null:JSON.stringify(body));}catch(error){settle(null,error);}
  });
}
window.nativeResult=(id,value,error)=>pending.get(id)?.(value,error?Object.assign(Error(typeof error==='string'?error:error.message),{code:error.code}):null);
const withTimeout=(promise,ms,label)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(label+'超时（'+Math.round(ms/1000)+'秒）')),ms);promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});});
function speechLoadInfo(){try{return JSON.parse(native?.speechProgress?.()||'null');}catch{return null;}}
function speechLoadText(info){
  if(!info)return '';
  const percent=typeof info.percent==='number'&&info.percent>=0?' · '+info.percent+'%':'';
  if(info.state==='copying')return '首次使用本机离线语音：正在复制语音模型（约 1.5GB）'+percent;
  if(info.state==='loading')return '正在加载本机语音模型（首次需要一些时间）…';
  return info.message||'';
}
function showSpeechLoad(info){
  const box=$('speech-progress'),bar=$('speech-progress-bar'),text=$('speech-progress-text');if(!box)return;
  const active=info&&(info.state==='copying'||info.state==='loading');box.hidden=!active;if(!active)return;
  text.textContent=speechLoadText(info);
  if(typeof info.percent==='number'&&info.percent>=0)bar.value=info.percent;else bar.removeAttribute('value');
}
let speechLoadState='';
function pollSpeechLoad(){
  const info=speechLoadInfo();if(!info)return null;
  showSpeechLoad(info);
  if(speechConfig.channel==='local'){
    if(info.state==='copying'||info.state==='loading')$('speech-status').textContent=speechLoadText(info);
    else if(info.state!==speechLoadState){
      if(info.state==='ready')$('speech-status').textContent='本机离线语音已就绪';
      else if(info.state==='error'&&info.message)$('speech-status').textContent=info.message;
    }
  }
  speechLoadState=info.state;return info;
}
async function waitLocalSpeech(signal){
  for(;;){
    signal?.throwIfAborted();
    const info=pollSpeechLoad();if(!info)return;
    if(info.state==='ready')return;
    if(info.state==='error')throw Error(info.message||'本机语音模型加载失败');
    if(info.state==='idle')native?.speechWarm?.();
    await new Promise(resolve=>setTimeout(resolve,400));
  }
}
function pose(value){
  const previous=state;
  const emotion=value.emotion&&value.emotion!=='custom'?emotionPatch('plana',value.emotion,value.intensity??state.intensity):{};
  state={...state,...emotion,...value,revision:state.revision+1};
  renderer.update(state,catalog);lifetime.observe(previous,state);
  clearTimeout(subtitleClear);if(state.subtitle)$('bubble').textContent=state.subtitle;else subtitleClear=setTimeout(()=>{if(!state.subtitle)$('bubble').textContent='';},400);$('bubble').classList.toggle('visible',settings.subtitles&&Boolean(state.subtitle));$('bubble').setAttribute('aria-hidden',String(!settings.subtitles||!state.subtitle));return state;
}
async function request(route,body,signal){
  signal?.throwIfAborted();
  if(route==='/api/control')return pose(body);
  if(route==='/api/action'){renderer.action(body.action);return state;}
  if(route==='/api/chat'){
    const answer=await agent.chat(body,signal);
    await whenVisible(signal);return answer;
  }
  if(route==='/api/tts'){
    if(speechConfig.channel==='local'){await waitLocalSpeech(signal);return network('/local/device/speech',{text:body.text},signal);}
    if(speechConfig.channel==='custom'){
      if(!speechConfig.ready)throw Error('语音通道尚未配置完成');
      return network('/local/device/speech',{text:body.text},signal);
    }
    try{return await network(route,body,signal);}
    catch(error){signal?.throwIfAborted();throw Error('内置语音暂不可用，请在“连接与服务”配置“我的语音 API”（'+error.message+'）');}
  }
  return network(route,body,signal);
}
function halt(){recovery?.reset();conversation?.cancel();lifetime?.cancel();player.pause();audio?.stop();renderer?.performance.end();if(state)pose({mouth:0,subtitle:''});}
function showComposer(show){
  $('composer').hidden=!show;command('focus',{value:show});
  if(show)setTimeout(()=>$('message').focus(),150);else $('message').blur();
}
function entry(user,reply){const p=document.createElement('p');p.textContent=user==='（普拉娜主动问话）'?`普拉娜 · 主动：${reply}`:`老师：${user}\n普拉娜：${reply}`;$('chat-log').append(p);while($('chat-log').children.length>30)$('chat-log').firstChild.remove();voice?.onReply?.(user,reply);}
async function send(event){
  event?.preventDefault();voice?.cancelDictation?.();const text=$('message').value.trim();if(!text||(busy&&!activeProactive))return;
  if(settings.remindersEnabled){
    const parsed=parseReminder(text);
    if(parsed){
      try{
        const row=reminders.add(parsed);$('message').value='';showComposer(false);
        busy=true;$('send').disabled=true;const when=reminderLabel(row);const epoch=++sendEpoch;
        conversation.run('','plana',true,settings.voice,{answer:{reply:`好的，我会在${when}提醒你：${row.title}`,speech:`わかりました。${when}にお知らせします。${row.title}`,control:{emotion:'neutral',intensity:.3,actions:[]}}}).finally(()=>{if(epoch===sendEpoch){busy=false;$('send').disabled=false;}});
        return;
      }catch(error){status(error.message);}
    }
  }
  if(activeProactive){sendEpoch++;halt();activeProactive=false;busy=false;}
  busy=true;$('send').disabled=true;
  proactive.userMessage();await proactive.interrupt();
  if(/^(?:普拉娜[，,。\s]*)?(?:先)?(?:安静|别打扰|不要主动说话|暂时别说话)/u.test(text))pauseAwareness();
  busy=true;sendFailed=false;const epoch=++sendEpoch;$('send').disabled=true;showComposer(false);const original=text;
  try{
    if(!connected){status('尚未连接聊天接口，正在重连…');await connect();if(!connected||epoch!==sendEpoch||paused)return;}
    await conversation.run(text,'plana',true,settings.voice);if(epoch===sendEpoch&&!sendFailed&&$('message').value.trim()===original)$('message').value='';
  }
  finally{if(epoch===sendEpoch){busy=false;$('send').disabled=false;}}
}
async function sendText(text){
  if(!text||paused)return false;
  busy=true;sendFailed=false;const epoch=++sendEpoch;$('send').disabled=true;
  try{
    if(!connected){status('尚未连接聊天接口，正在重连…');await connect();if(!connected||epoch!==sendEpoch||paused)return false;}
    await conversation.run(text,'plana',true,settings.voice);
    return true;
  }finally{if(epoch===sendEpoch){busy=false;$('send').disabled=false;}}
}
function cancelTurn(){sendEpoch++;halt();busy=false;$('send').disabled=false;}
async function touchVoice(preview=false){
  if(busy)return;
  renderer.action('pat');if(!preview&&!settings.touchVoice)return;
  try{
    halt();await audio.ensureContext();
    const line=1+Math.floor(Math.random()*5);player.src=`/voices/np0035_work_talk_${line}.ogg`;
    await audio.file(player);renderer.performance.start();await player.play();status('原声互动');
  }catch(error){status('原声播放失败：'+error.message);}
}
async function connect(){
  connected=false;$('reconnect').disabled=true;
  try{
    if(apiConfig.channel==='custom'){if(!apiConfig.ready)throw Error('聊天接口尚未配置');}
    else{const config=await network('/api/inference/config');if(!config.chatReady)throw Error('聊天接口尚未配置');}
    connected=true;status('老师，想说些什么？');
  }
  catch(error){status(error.message+' · 点击重新连接');}
  finally{$('reconnect').disabled=false;}
}
async function announcement(){
  try{
    const envelope=await network('/api/releases/latest');
    // Announcements are informational only. Desktop EXE metadata is never installed on Android.
    const key=await fetch('/update-public-key.json').then(r=>r.json());
    const der=Uint8Array.from(atob(key.publicKey.replace(/-----[^-]+-----/g,'').replace(/\s/g,'')),c=>c.charCodeAt(0));
    const publicKey=await crypto.subtle.importKey('spki',der,{name:'Ed25519'},false,['verify']);
    const signature=Uint8Array.from(atob(envelope.signature),c=>c.charCodeAt(0));
    if(!await crypto.subtle.verify('Ed25519',publicKey,signature,new TextEncoder().encode(envelope.payload)))throw Error('公告签名无效');
    const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(envelope.payload),c=>c.charCodeAt(0))));
    if(data.schema!==1||!Number.isFinite(Date.parse(data.checkedAt))||Math.abs(Date.now()-Date.parse(data.checkedAt))>86400000)return;
    const a=data.announcement;if(!a?.body||a.id===localStorage.getItem('announcement'))return;
    $('announcement-title').textContent=a.title||'软件公告';$('announcement-body').textContent=a.body;
    $('announcement').showModal();$('announcement-close').onclick=()=>{$('announcement').close();localStorage.setItem('announcement',a.id);};
  }catch(error){console.info('Announcement unavailable:',error.message);}
}
function configure(){
  const next={...settings};for(const [key,id]of Object.entries(settingControls))next[key]=typeof settings[key]==='boolean'?$(id).checked:typeof settings[key]==='string'?$(id).value:Number($(id).value);
  settings=normalizeSettings(next);applySettings();
  proactive?.touch();if(!settings.agentEnabled||!settings.awarenessEnabled||!settings.windowTextEnabled)agent?.clearMemory();
  syncNativeSettings().catch(e=>status(e.message));
}
const settingControls={theme:'theme',accent:'accent',uiFont:'ui-font',reduceMotion:'reduce-motion',modelX:'model-x',modelY:'model-y',flip:'model-flip',character:'character',headpat:'headpat',subtitleX:'subtitle-x',subtitleY:'subtitle-y',subtitleWidth:'subtitle-width',voice:'voice',touchVoice:'touch-voice',zoom:'zoom',font:'font',subtitles:'subtitles',subtitleLines:'subtitle-lines',subtitleSeconds:'subtitle-seconds',subtitleTail:'subtitle-tail',agentEnabled:'agent-enabled',awarenessEnabled:'awareness-enabled',windowTextEnabled:'window-text',proactiveEnabled:'proactive-enabled',proactiveVoice:'proactive-voice',awarenessPollSeconds:'poll-seconds',proactiveInterval:'check-seconds',proactiveCooldown:'cooldown-seconds',clickEffect:'click-effect',dragEffect:'drag-effect',startupAnimation:'startup-animation',standbyEnabled:'standby-enabled',standbyMinutes:'standby-minutes',remindersEnabled:'reminders-enabled',visionEnabled:'vision-enabled',visionInterval:'vision-interval'};
function applySettings(){localStorage.setItem('settings',JSON.stringify(settings));document.documentElement.style.setProperty('--subtitle',settings.font+'px');document.documentElement.style.setProperty('--subtitle-lines',String(settings.subtitleLines));for(const [key,id]of Object.entries(settingControls)){if(typeof settings[key]==='boolean')$(id).checked=settings[key];else $(id).value=settings[key];}document.documentElement.dataset.theme=settings.theme;document.documentElement.dataset.accent=settings.accent;document.documentElement.dataset.reduceMotion=String(settings.reduceMotion);document.documentElement.style.setProperty('--ui-font',settings.uiFont+'px');for(const [key,css]of [['subtitleX','--subtitle-x'],['subtitleY','--subtitle-y'],['subtitleWidth','--subtitle-width']])document.documentElement.style.setProperty(css,settings[key]+'%');if(state)pose({zoom:settings.zoom,x:settings.modelX,y:settings.modelY,flip:settings.flip,character:settings.character});renderer?.desktop.configure({headpat:settings.headpat,mouseTracking:false,clickThrough:false});lifetime?.refreshSubtitle();extras?.update();refreshPickers();}
function syncNativeSettings(){return network('/local/device/settings',{agentEnabled:settings.agentEnabled,awarenessEnabled:settings.awarenessEnabled,windowTextEnabled:settings.windowTextEnabled,visionEnabled:settings.visionEnabled,visionInterval:settings.visionInterval,awarenessPausedUntil:proactive?.pausedUntil||0});}
function pauseAwareness(){proactive.pause(30);agent.clearMemory();observation=null;syncNativeSettings().catch(e=>status(e.message));}
function whenVisible(signal){signal.throwIfAborted();if(!backgrounded)return Promise.resolve();return new Promise((resolve,reject)=>{const finish=()=>{signal.removeEventListener('abort',abort);resumeWaiters=resumeWaiters.filter(f=>f!==finish);signal.aborted?reject(new DOMException('已停止','AbortError')):resolve();};const abort=()=>finish();resumeWaiters.push(finish);signal.addEventListener('abort',abort,{once:true});});}
function syncModelSelect(selectId,inputId){const select=$(selectId),input=$(inputId);if(!select||!input)return;const value=input.value.trim();if(value&&!Array.from(select.options).some(o=>o.value===value))select.append(new Option(value,value));select.value=value;refreshPickers();}
function renderApi(value){apiConfig=value;setChannel('api-channel',value.channel);$('api-url').value=value.url||'';$('api-model').value=value.model||'';syncModelSelect('api-model-select','api-model');$('api-mode').value=value.promptMode||'system';$('api-key').value='';$('api-key').placeholder=value.hasApiKey?'已保存，留空保留':'可选';}
async function saveApi(clear=false){
  if(savingApi)return;savingApi=true;for(const button of $('api-form').querySelectorAll('button'))button.disabled=true;
  sendEpoch++;halt();proactive.interrupt();busy=false;activeProactive=false;$('send').disabled=false;
  const key=$('api-key').value;
  const patch=clear?{apiKey:''}:{channel:channelValue('api-channel'),url:$('api-url').value.trim(),model:$('api-model').value.trim(),promptMode:$('api-mode').value,...(key?{apiKey:key}:{})};
  $('api-status').textContent='正在保存…';
  try{const saved=await network('/local-api/settings',patch);renderApi(saved);$('api-status').textContent=saved.channel==='custom'&&!saved.ready?'已切换为“我的 API”，请填写接口地址和模型后保存。':'已保存；Key 仅保存在本机。';if(saved.channel!=='custom'||saved.ready)await connect();}catch(error){$('api-status').textContent=error.message;}finally{savingApi=false;for(const button of $('api-form').querySelectorAll('button'))button.disabled=false;}
}
async function testApi(){
  const form=$('api-form'),status=$('api-status');if(savingApi)return;
  for(const button of form.querySelectorAll('button'))button.disabled=true;status.textContent='正在测试连接…';
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  try{
    if(channelValue('api-channel')!=='custom')throw new Error('请先把通道切换为“我的 API”并保存');
    const url=$('api-url').value.trim(),model=$('api-model').value.trim(),key=$('api-key').value;
    if(!url)throw new Error('请先填写接口地址');
    if(!model)throw new Error('请先填写或选择模型');
    const saved=await network('/local-api/settings',{channel:'custom',url,model,promptMode:$('api-mode').value,...(key?{apiKey:key}:{})});
    renderApi(saved);
    const result=await network('/local-api/chat',{model,messages:[{role:'user',content:'只回复 OK'}],max_tokens:16,stream:false},controller.signal);
    status.textContent='连接成功：'+String(result.content||'').trim().slice(0,40);
    await connect();
  }catch(error){status.textContent='连接失败：'+(error.name==='AbortError'?'请求超时':error.message);}
  finally{clearTimeout(timer);for(const button of form.querySelectorAll('button'))button.disabled=false;}
}
async function loadModels(route,{url,key,statusId,listId,selectId,inputId,label}){
  const status=$(statusId),list=listId?$(listId):null,input=$(inputId),select=selectId?$(selectId):null;if(!status||!input)return;
  status.textContent='正在获取模型列表…';
  try{
    if(!url||!url.trim())throw new Error('请先填写接口地址');
    const result=await network(route,{...(url&&url.trim()?{url:url.trim()}:{}),...(key?{apiKey:key}:{})});
    const models=Array.isArray(result.models)?result.models:[];
    if(list)list.replaceChildren(...models.map(id=>{const option=document.createElement('option');option.value=id;return option;}));
    if(select){select.replaceChildren(new Option('选择模型',''));for(const id of models)select.append(new Option(id,id));const current=input.value.trim();if(current&&!models.includes(current))select.append(new Option(current,current));select.value=current;select.onchange=()=>{if(select.value)input.value=select.value;};refreshPickers();}
    if(!models.length){status.textContent=label+'没有返回可用模型';return;}
    status.textContent=`已获取 ${models.length} 个模型，请在下拉框中选择或直接输入`;
    if(!input.value.trim()&&models.length===1){input.value=models[0];if(select)select.value=models[0];}
  }catch(error){status.textContent=error.message;}
}
const modelLoaders={
  'api-model-select':()=>loadModels('/local-api/models',{url:$('api-url').value,key:$('api-key').value,statusId:'api-status',selectId:'api-model-select',inputId:'api-model',label:'文本通道'}),
  'vision-model-select':()=>loadModels('/local-api/vision/models',{url:$('vision-url').value,key:$('vision-key').value,statusId:'vision-status',selectId:'vision-model-select',inputId:'vision-model',label:'视觉通道'}),
  'speech-model-select':()=>loadModels('/local-api/speech/models',{url:$('speech-url').value,key:$('speech-key').value,statusId:'speech-status',selectId:'speech-model-select',inputId:'speech-model',label:'语音通道'})
};
const pickerSelected=select=>select.options[select.selectedIndex]?.textContent||'';
function refreshPickers(){for(const select of document.querySelectorAll('select.pick-native')){const button=select.nextElementSibling;if(button?.classList.contains('pick-toggle'))button.textContent=pickerSelected(select)||'请选择';}}
function renderPickerList(){
  const select=$($('picker').dataset.select),list=$('picker-list');list.replaceChildren();
  if(!select||!select.options.length){const p=document.createElement('p');p.className='hint';p.textContent='暂无可选项';list.append(p);return;}
  for(const option of select.options){
    const button=document.createElement('button');button.type='button';button.setAttribute('role','option');button.setAttribute('aria-selected',String(option.value===select.value));button.textContent=option.textContent||option.value;
    button.onclick=()=>{select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));$('picker').close();refreshPickers();};
    list.append(button);
  }
}
async function openPicker(select){
  const dialog=$('picker');dialog.dataset.select=select.id;$('picker-title').textContent=select.closest('label')?.firstChild?.textContent?.trim()||'请选择';
  if(select.options.length<=1&&modelLoaders[select.id]){const list=$('picker-list');list.replaceChildren();const p=document.createElement('p');p.className='hint';p.textContent='正在获取模型列表…';list.append(p);dialog.showModal();try{await modelLoaders[select.id]();}catch{}renderPickerList();return;}
  renderPickerList();dialog.showModal();
}
function enhanceSelects(){
  for(const select of document.querySelectorAll('dialog select')){if(select.classList.contains('pick-native'))continue;select.classList.add('pick-native');const button=document.createElement('button');button.type='button';button.className='pick-toggle';button.setAttribute('aria-haspopup','listbox');button.onclick=()=>openPicker(select);select.after(button);}
  $('picker-close').onclick=()=>$('picker').close();refreshPickers();
}
function renderVision(value){
  visionConfig=value;$('vision-url').value=value.url||'';$('vision-model').value=value.model||'';syncModelSelect('vision-model-select','vision-model');$('vision-key').value='';
  $('vision-key').placeholder=value.hasApiKey?'已保存，留空保留':'可选';
  $('vision-status').textContent=value.channel==='cloud'?'使用云端默认视觉':value.ready?'视觉通道已就绪':'视觉通道尚未配置';
}
async function saveVision(clear=false){
  const key=$('vision-key').value;
  const patch=clear?{apiKey:''}:{url:$('vision-url').value.trim(),model:$('vision-model').value.trim(),...(key?{apiKey:key}:{})};
  $('vision-status').textContent='正在保存…';
  try{renderVision(await network('/local-api/vision',patch));$('vision-status').textContent='已保存';}
  catch(error){$('vision-status').textContent=error.message;}
}
function renderSpeech(value){
  speechConfig=value;setChannel('speech-channel',value.channel||'cloud');$('speech-mode').value=value.mode||'openai';
  $('speech-url').value=value.url||'';$('speech-model').value=value.model||'';syncModelSelect('speech-model-select','speech-model');$('speech-voice').value=value.voice||'';
  $('speech-speed').value=value.speed||'1';$('speech-ref-audio').value=value.referenceAudio||'';
  $('speech-ref-text').value=value.referenceText||'';$('speech-ref-lang').value=value.referenceLanguage||'ja';
  $('speech-text-lang').value=value.textLanguage||'ja';$('speech-key').value='';
  $('speech-key').placeholder=value.hasApiKey?'已保存，留空保留':'可选';
  $('speech-status').textContent=value.channel==='local'?(value.ready?'本机离线语音已启用':'此设备暂不支持本机离线语音'):value.channel==='custom'?(value.ready?'自定义语音通道已就绪':'自定义语音通道尚未配置完成'):'使用云端默认语音';
}
async function saveSpeech(clear=false){
  const key=$('speech-key').value;
  const patch=clear?{apiKey:''}:{channel:channelValue('speech-channel'),mode:$('speech-mode').value,url:$('speech-url').value.trim(),model:$('speech-model').value.trim(),voice:$('speech-voice').value.trim(),speed:$('speech-speed').value,referenceAudio:$('speech-ref-audio').value.trim(),referenceText:$('speech-ref-text').value.trim(),referenceLanguage:$('speech-ref-lang').value,textLanguage:$('speech-text-lang').value,...(key?{apiKey:key}:{})};
  $('speech-status').textContent='正在保存…';
  try{const saved=await network('/local-api/speech',patch);renderSpeech(saved);$('speech-status').textContent=saved.channel==='custom'&&!saved.ready?'已切换为“我的语音 API”，请填写接口地址和必需项后保存。':'已保存';}
  catch(error){$('speech-status').textContent=error.message;}
}
async function switchApiChannel(){
  const channel=channelValue('api-channel');$('api-status').textContent='正在切换通道…';
  try{const saved=await network('/local-api/settings',{channel});renderApi(saved);connected=false;$('api-status').textContent=channel==='cloud'?'已切换为“内置服务器”。':saved.ready?'已切换为“我的 API”。':'已切换为“我的 API”，请填写接口地址和模型后保存。';if(saved.channel!=='custom'||saved.ready)await connect();}
  catch(error){$('api-status').textContent='切换失败：'+error.message;renderApi(apiConfig);}
}
async function switchSpeechChannel(){
  const channel=channelValue('speech-channel');$('speech-status').textContent='正在切换通道…';
  try{const saved=await network('/local-api/speech',{channel});renderSpeech(saved);$('speech-status').textContent=channel==='cloud'?'已切换为“内置云端”。':channel==='local'?(saved.ready?'已切换为“本机离线语音”。首次使用会把语音模型复制到应用存储。':'此设备暂不支持本机离线语音'):saved.ready?'已切换为“我的语音 API”。':'已切换为“我的语音 API”，请填写接口地址和必需项后保存。';}
  catch(error){$('speech-status').textContent='切换失败：'+error.message;renderSpeech(speechConfig);}
}
function renderUpdate(result){
  if(!result||!result.available){$('update-status').textContent=result?.message||'已是最新版本';$('update-install').hidden=true;return;}
  $('update-status').textContent=`发现新版本 ${result.version||''}${result.notes?' · '+result.notes:''}`;
  $('update-install').hidden=!result.apkUrl;$('update-install').dataset.url=result.apkUrl||'';$('update-install').dataset.version=result.version||'';
}
async function checkUpdate(){
  $('update-status').textContent='正在检查更新…';
  try{renderUpdate(await network('/local/device/update/check'));}catch(error){$('update-status').textContent=error.message;}
}
function installUpdate(){
  const url=$('update-install').dataset.url,version=$('update-install').dataset.version;
  if(!url)return;$('update-status').textContent='正在下载安装包…';command('install-update',{url,version});
}
function renderReminders(rows){
  const list=$('reminder-list');if(!list)return;list.replaceChildren();
  if(!rows.length){const p=document.createElement('p');p.className='hint';p.textContent='还没有提醒。试着说“10 分钟后提醒我”。';list.append(p);return;}
  for(const row of rows){
    const item=document.createElement('div');item.className='reminder-row';
    const label=document.createElement('span');label.textContent=row.title;
    const when=document.createElement('small');when.textContent=reminderLabel(row)+(row.voice?' · 语音':'');
    const remove=document.createElement('button');remove.type='button';remove.textContent='删除';remove.onclick=()=>{reminders.remove(row.id);};
    item.append(label,when,remove);list.append(item);
  }
}
function deliverReminder(row){
  if(busy||paused||backgrounded)return false;
  busy=true;activeProactive=true;const epoch=++sendEpoch;
  conversation.run('','plana',true,row.voice&&settings.voice,{proactive:true,answer:{reply:`老师，提醒时间到了：${row.title}`,speech:`先生、時間になりました。${row.title}`,control:{emotion:'neutral',intensity:.3,actions:[]}}}).finally(()=>{if(epoch===sendEpoch){busy=false;activeProactive=false;}});
  return true;
}
function installExtraControls(){
  $('vision-form').onsubmit=event=>{event.preventDefault();saveVision();};$('vision-clear').onclick=()=>saveVision(true);
  $('vision-models-load').onclick=()=>loadModels('/local-api/vision/models',{url:$('vision-url').value,key:$('vision-key').value,statusId:'vision-status',listId:'vision-models',selectId:'vision-model-select',inputId:'vision-model',label:'视觉通道'});
  $('speech-form').onsubmit=event=>{event.preventDefault();saveSpeech();};$('speech-clear').onclick=()=>saveSpeech(true);
  $('speech-models-load').onclick=()=>loadModels('/local-api/speech/models',{url:$('speech-url').value,key:$('speech-key').value,statusId:'speech-status',listId:'speech-models',selectId:'speech-model-select',inputId:'speech-model',label:'语音通道'});
  $('speech-channel').onchange=switchSpeechChannel;
  $('update-check').onclick=checkUpdate;$('update-install').onclick=installUpdate;
  $('logs-export').onclick=()=>command('export-logs');$('logs-share').onclick=()=>command('share-logs');
  $('auto-start').onchange=()=>command('autostart',{value:$('auto-start').checked});
  $('reminder-form').onsubmit=event=>{
    event.preventDefault();
    try{
      const when=$('reminder-when').value;
      if($('reminder-daily').checked){
        const time=when.length>=16?when.slice(11,16):when;
        if(!/^\d{2}:\d{2}$/.test(time))throw Error('请填写提醒时间');
        reminders.add({title:$('reminder-title').value,daily:true,time,voice:$('reminder-voice').checked});
      }else{
        const at=Date.parse(when);if(!Number.isFinite(at))throw Error('请填写提醒时间');
        reminders.add({title:$('reminder-title').value,daily:false,at,voice:$('reminder-voice').checked});
      }
      $('reminder-form').reset();$('reminder-status').textContent='已添加提醒';
    }catch(error){$('reminder-status').textContent=error.message;}
  };
  renderReminders(reminders.list());
  network('/local/device/state').then(value=>{if(value&&typeof value.autoStart==='boolean')$('auto-start').checked=value.autoStart;}).catch(()=>{});
}
function installLogControls(){
  $('settings-open').onclick=$('overlay-menu').onclick=()=>{command('focus',{value:true});$('settings').showModal();};
  $('settings-close').onclick=()=>{$('settings').close();command('focus',{value:false});};
  $('logs-upload').onclick=async()=>{
    const button=$('logs-upload');button.disabled=true;$('logs-status').textContent='正在上传…';
    try{const report=JSON.parse(native.logs());report.requestId=crypto.randomUUID();report.note=$('logs-note').value.trim();const result=await network('/api/diagnostics/logs',report);$('logs-status').textContent='日志已上传 · '+result.id;$('logs-note').value='';}
    catch(error){$('logs-status').textContent=error.message;}finally{button.disabled=false;}
  };
}
function installControls(){
  for(const button of document.querySelectorAll('[data-page]'))button.onclick=()=>{
    for(const tab of document.querySelectorAll('[data-page]'))tab.setAttribute('aria-pressed',String(tab===button));
    for(const page of document.querySelectorAll('[data-settings-page]'))page.hidden=page.dataset.settingsPage!==button.dataset.page;
    document.querySelector('.settings-pages').scrollTop=0;button.scrollIntoView({block:'nearest',inline:'nearest'});
  };
  $('composition-reset').onclick=()=>{Object.assign(settings,{zoom:1,modelX:0,modelY:0,flip:false});applySettings();};
  $('subtitle-reset').onclick=()=>{Object.assign(settings,{font:15,subtitleX:11,subtitleY:5,subtitleWidth:78,subtitleLines:3});applySettings();};
  $('voice-preview').onclick=()=>touchVoice(true);
  $('audio-resume').onclick=()=>recovery?.resume();
  $('chat-history').onclick=()=>{command('focus',{value:true});$('history').showModal();};

  $('composer').onsubmit=send;
  $('message').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}};
  $('chat-open').onclick=()=>showComposer(true);$('composer-close').onclick=()=>{voice?.cancelDictation?.();showComposer(false);};
  $('settings-open').onclick=$('overlay-menu').onclick=()=>{command('focus',{value:true});$('settings').showModal();};
  $('settings-close').onclick=()=>{$('settings').close();command('focus',{value:false});};
  $('overlay-start').onclick=()=>command('overlay');$('return-app').onclick=()=>command('open');
  $('overlay-stop').onclick=()=>{command('open');};
  $('locked').onchange=()=>command('lock',{value:$('locked').checked});
  $('pass').onclick=()=>{if(confirm('开启后从通知栏点击“恢复触摸”即可恢复操作。')){$('settings').close();command('pass',{value:true});}};
  $('window-size').oninput=()=>command('resize',{scale:Number($('window-size').value)});
  $('geometry-apply').onclick=()=>command('resize',{width:Number($('window-width').value),height:Number($('window-height').value),x:Number($('window-x').value),y:Number($('window-y').value)});
  $('accessibility-open').onclick=()=>command('accessibility');
  $('pause-awareness').onclick=pauseAwareness;$('resume-awareness').onclick=()=>{proactive.resume();syncNativeSettings().catch(e=>status(e.message));};
  $('api-form').onsubmit=event=>{event.preventDefault();saveApi();};$('api-clear').onclick=()=>saveApi(true);$('api-test').onclick=testApi;
  $('api-models-load').onclick=()=>loadModels('/local-api/models',{url:$('api-url').value,key:$('api-key').value,statusId:'api-status',listId:'api-models',selectId:'api-model-select',inputId:'api-model',label:'文本通道'});
  $('api-channel').onchange=switchApiChannel;
  $('pet').onclick=()=>renderer.action('pat');$('stop').onclick=cancelTurn;$('reconnect').onclick=connect;
  $('history-open').onclick=()=>{$('settings').close();$('history').showModal();};$('history-close').onclick=()=>{$('history').close();command('focus',{value:false});};
  $('history-clear').onclick=()=>{halt();conversation.clear();$('chat-log').replaceChildren();};
  for(const id of Object.values(settingControls))$(id).onchange=configure;
  $('voice').checked=settings.voice;$('touch-voice').checked=settings.touchVoice;$('zoom').value=settings.zoom;$('font').value=settings.font;
  document.documentElement.style.setProperty('--subtitle',settings.font+'px');
  $('feedback').onsubmit=async event=>{
    event.preventDefault();const button=event.submitter;button.disabled=true;
    try{feedbackId??=crypto.randomUUID();const result=await network('/api/feedback',{requestId:feedbackId,category:$('feedback-category').value,title:$('feedback-title').value.trim(),content:$('feedback-content').value.trim(),appVersion:'android-0.4.6'});$('feedback-status').textContent='反馈已收到 · '+result.id;$('feedback').reset();feedbackId=null;}
    catch(error){$('feedback-status').textContent=error.message;}finally{button.disabled=false;}
  };
}
function touchControls(){
  const canvas=$('canvas');const pointers=new Map();let gesture,pinch;
  canvas.onpointerdown=event=>{
    extras?.touch();
    canvas.setPointerCapture(event.pointerId);pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pointers.size>1){renderer.desktop.pet('end',0);if(gesture)clearTimeout(gesture.longTimer);gesture=null;const [a,b]=[...pointers.values()];pinch={distance:Math.hypot(a.x-b.x,a.y-b.y),zoom:state.zoom};return;}
    extras?.click(event.clientX,event.clientY);
    const bounds=canvas.getBoundingClientRect(),head=renderer.regions?.head;const x=event.clientX-bounds.left,y=event.clientY-bounds.top;
    const isHead=head&&x>=head.x&&x<=head.x+head.width&&y>=head.y&&y<=head.y+head.height;
    gesture={x:event.screenX,y:event.screenY,startX:event.screenX,startY:event.screenY,moved:false,head:isHead,time:Date.now(),long:false};
    gesture.longTimer=setTimeout(()=>{if(gesture&&!gesture.moved&&!gesture.long){gesture.long=true;renderer.desktop.pet('end',0);extras?.openMenu();}},650);
    if(isHead&&settings.headpat)renderer.desktop.pet('start',event.clientX,head);
  };
  canvas.onpointermove=event=>{
    if(!pointers.has(event.pointerId))return;pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pointers.size>1&&pinch){const [a,b]=[...pointers.values()];const next=Math.max(.3,Math.min(3,pinch.zoom*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(pinch.distance,1)));pose({zoom:next});$('zoom').value=next;return;}
    if(!gesture)return;
    const dx=event.screenX-gesture.x,dy=event.screenY-gesture.y;
    if(Math.hypot(event.screenX-gesture.startX,event.screenY-gesture.startY)>7){gesture.moved=true;clearTimeout(gesture.longTimer);}
    if(gesture.head&&settings.headpat)renderer.desktop.pet('move',event.clientX,renderer.regions?.head);
    else if(isOverlay&&gesture.moved)command('drag',{dx,dy});
    if(gesture.moved)extras?.trail(event.clientX,event.clientY);
    gesture.x=event.screenX;gesture.y=event.screenY;
  };
  const end=event=>{
    pointers.delete(event.pointerId);renderer.desktop.pet('end',0);
    if(gesture)clearTimeout(gesture.longTimer);
    if(event.type==='pointerup'&&gesture&&!gesture.moved&&!gesture.long&&Date.now()-gesture.time<450&&!gesture.head)touchVoice();
    if(pinch){settings.zoom=state.zoom;localStorage.setItem('settings',JSON.stringify(settings));}
    gesture=null;if(pointers.size===0)pinch=null;
  };canvas.onpointerup=end;canvas.onpointercancel=end;
}
window.mobileMode=value=>{isOverlay=value;document.body.classList.toggle('overlay',value);$('overlay-start').hidden=value;$('return-app').hidden=!value;$('overlay-menu').hidden=!value;$('overlay-settings').hidden=!value;$('geometry-settings').hidden=!value;if(!voice?.listening)showComposer(false);};
window.mobileGeometry=(width,height,x,y)=>{for(const [id,value]of Object.entries({'window-width':width,'window-height':height,'window-x':x,'window-y':y}))$(id).value=Math.round(value);};
window.mobileWindow=(locked,pass)=>{$('locked').checked=locked;$('pass').textContent=pass?'点击穿透中':'开启点击穿透';};
window.mobileBack=()=>{const open=document.querySelector('dialog[open]');if(open){open.close();command('focus',{value:false});}else if(!$('composer').hidden)showComposer(false);else command('background');};
window.mobileShortcut=name=>extras?.shortcut(name);
window.mobileBackground=()=>{voice?.suspend?.();recovery?.reset();backgrounded=true;proactive?.touch();agent?.clearMemory();observation=null;player.pause();audio?.context?.suspend();if(renderer)renderer.state=null;};
window.mobilePause=()=>{voice?.suspend?.();diagnostic('app_pause');paused=true;backgrounded=true;proactive?.touch();agent?.clearMemory();observation=null;sendFailed=true;sendEpoch++;busy=false;activeProactive=false;$('send').disabled=false;halt();if(audio?.context)audio.context.suspend();if(renderer){renderer.state=null;renderer.desktop.pet('end',0);}for(const [id,settle]of pending){native?.cancel(id);settle(null,new DOMException('已暂停','AbortError'));}for(const finish of [...resumeWaiters])finish();};
window.mobileResume=()=>{diagnostic('app_resume');paused=false;backgrounded=false;proactive?.touch();audio?.context?.resume().catch(()=>{});for(const finish of [...resumeWaiters])finish();if(renderer&&state)renderer.state=state;if(conversation&&!connected&&!pending.size)connect();};
async function boot(){
  extras=createExtras({getSettings:()=>settings,patch:value=>{settings=normalizeSettings({...settings,...value});applySettings();},onChat:()=>showComposer(true)});
  extras.applyTheme();
  const startup=extras.showStartup();
  const bootStart=performance.now();
  let bootStage='准备',bootFinished=false;
  window.__bootStage=()=>bootStage;
  const watchdog=setInterval(()=>{if(bootFinished)return;let extra='';try{const info=native?.diag?.();if(info)extra=' · 待回'+info.waiting+' 主线程'+info.mainAgeMs+'ms 已回'+info.results;}catch{}const text='仍在启动：'+bootStage+' '+Math.round((performance.now()-bootStart)/1000)+'s'+extra;if(!$('startup').hidden)$('startup-text').textContent=text;else $('loading').textContent=text;},1500);
  try{
    bootStage='读取界面目录';catalog=await fetch('/catalog.json').then(r=>r.json());
    state={character:settings.character,revision:0,expression:'00',mouthMode:'auto',mouth:0,closedMouth:'Mouth_01',openMouth:'Mouth_04',gazeX:0,gazeY:0,zoom:settings.zoom,x:settings.modelX,y:settings.modelY,subtitle:'',emotion:'neutral',intensity:.3,halo:'auto',headTilt:0,bodyLean:0,haloLift:0,haloRotation:0,blush:-1,sweat:-1,tears:-1,flip:settings.flip};
    bootStage='创建角色渲染器';renderer=new PresenterRenderer($('canvas'),message=>{$('loading').textContent=message;});renderer.desktop.configure({headpat:true,mouseTracking:false,clickThrough:false});
    lifetime=new ReplyLifetime({readState:()=>state,pose:async value=>pose(value),timing:()=>({silentMaxMs:settings.subtitleSeconds*1000,audioTailMs:settings.subtitleTail*1000}),onError:e=>status(e.message)});
    const mouth=new SpeechMouth();audio=new AudioDriver({mouth:(amount,features)=>{if(state&&!paused)pose(mouth.sample(state,amount,features,performance.now()));},meter:()=>{},status:()=>{}});
    conversation=new Conversation({request,textWhileWaiting:true,pose:async value=>pose(value),prepare:async()=>{await audio.ensureContext();},stop:halt,status,reply:entry,begin:voice=>{if(voice){lifetime.expectAudio();renderer.performance.prepare();}},failed:()=>{sendFailed=true;lifetime.audioEnded();},
      play:async(value,signal,onStarted,waitForEnd)=>{
        if(objectURL)URL.revokeObjectURL(objectURL);const bytes=Uint8Array.from(atob(value.audio),c=>c.charCodeAt(0));objectURL=URL.createObjectURL(new Blob([bytes],{type:value.mime||'audio/wav'}));player.src=objectURL;
        await audio.file(player);signal.throwIfAborted();await startPlayback(player,signal,onStarted,waitForEnd);
      }});
    recovery=new PlaybackRecovery({player,context:()=>audio?.context,allowed:()=>!paused&&!backgrounded,onChange:(waiting,error)=>{
      $('audio-resume').hidden=!waiting;
      if(waiting)status(error?'暂时无法恢复语音，请重试播放':'语音已暂停，点击“继续播放”恢复');
    }});
    player.onplaying=()=>{diagnostic('audio_playing');renderer.performance.start();lifetime.audioStarted();};player.onended=()=>{diagnostic('audio_ended');audio.stop();renderer.performance.end();lifetime.audioEnded();status('老师，我在。');};player.onerror=()=>{diagnostic('audio_error');audio.stop();lifetime.audioEnded();status('语音播放失败，请重试');};
    const observationAllowed=()=>settings.agentEnabled&&settings.awarenessEnabled&&!paused&&!backgrounded&&Date.now()>=proactive.pausedUntil&&native?.accessibility?.();
    agent=createMobileAgent({network,chat:channel,settings:()=>settings,observationAllowed,confirm:async()=>true});
    reminders=createReminders({getSettings:()=>settings,deliver:deliverReminder,notify:row=>command('notify',{title:'普拉娜提醒',text:row.title}),onChange:renderReminders});
    proactive=globalThis.PlanaInitiative.createProactiveController({settings:()=>settings,observation:()=>observation,history:()=>conversation.histories.plana,now:()=>Date.now(),
      blocked:()=>paused||backgrounded?'应用已暂停':!isOverlay?'开启悬浮角色后可主动陪伴':!connected?'等待云端连接':!native?.accessibility?.()?'请先开启系统辅助功能':busy||!player.paused||!$('composer').hidden||voice?.active||document.querySelector('dialog[open]')?'正在聊天或设置中':'',
      generate:(body,signal,options)=>agent.chat({...body,...(conversation.engagements.plana?{engagement:conversation.engagements.plana}:{})},signal,options),
      deliver:async answer=>{
        if(busy||paused||backgrounded||!$('composer').hidden||document.querySelector('dialog[open]'))return false;
        busy=true;activeProactive=true;const epoch=++sendEpoch;
        conversation.run('', 'plana',true,settings.proactiveVoice,{proactive:true,answer}).finally(()=>{if(epoch===sendEpoch){busy=false;activeProactive=false;}});
        return true;
      },onError:()=>diagnostic('proactive_failed',{errorType:'RequestError'})});
    document.addEventListener('pointerdown',()=>{proactive.touch();extras?.touch();},{passive:true});$('message').addEventListener('input',()=>{proactive.touch();extras?.touch();});
    voice=createVoice({$,native,status,player,getSettings:()=>settings,sendText,cancelTurn,showComposer,diagnostic});
    bootStage='渲染角色与控制';$('bubble').hidden=false;renderer.update(state,catalog);installControls();voice.install();installExtraControls();enhanceSelects();touchControls();applySettings();setInterval(refreshPickers,400);
    bootStage='同步原生设置';await withTimeout(syncNativeSettings(),8000,'原生设置同步').catch(error=>{diagnostic('boot_step_failed',{stage:'settings',errorType:error.name||'Error'});status(error.message);});
    bootStage='读取接口设置';try{renderApi(await withTimeout(network('/local-api/settings'),8000,'读取接口设置'));}catch(error){diagnostic('boot_step_failed',{stage:'api',errorType:error.name||'Error'});status(error.message);}
    bootStage='读取视觉与语音设置';try{renderVision(await withTimeout(network('/local-api/vision'),8000,'读取视觉设置'));renderSpeech(await withTimeout(network('/local-api/speech'),8000,'读取语音设置'));}catch(error){status(error.message);}
    setInterval(()=>{
      if(paused||backgrounded)return;
      if(Date.now()-lastSample>=settings.awarenessPollSeconds*1000){lastSample=Date.now();try{observation=observationAllowed()?JSON.parse(native.observation()):null;}catch{observation=null;}if(!observationAllowed())agent.clearMemory();}
      proactive.tick().catch(()=>{});reminders?.tick();const info=proactive.inspect();$('awareness-status').textContent=`${info.reason} · 未获回应 ${info.unanswered}/${info.unansweredLimit} 次 · 已判断 ${info.checks} 次`;
    },1000);
    bootStage='连接聊天通道';
    if(paused){renderer.state=null;bootFinished=true;clearInterval(watchdog);startup.complete();}else connect().finally(()=>{bootFinished=true;clearInterval(watchdog);startup.complete();if(!paused)announcement();});
    window.mobileDiagnostics=()=>({...renderer.diagnostics(),state,connected,busy,pending:pending.size,mode:isOverlay?'overlay':'app',initiative:proactive.inspect()});
    diagnostic('web_ready');
  }catch(error){diagnostic('boot_failed',{errorType:error.name||'Error'});bootFinished=true;clearInterval(watchdog);$('startup').hidden=false;$('startup-text').textContent='启动失败：'+error.message;$('loading').textContent='启动失败：'+error.message;}
}
if(native)setInterval(pollSpeechLoad,500);
installLogControls();boot();
