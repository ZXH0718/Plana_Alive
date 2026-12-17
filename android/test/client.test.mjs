import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {normalizeSettings} from '../web/settings.js';
import {createChatChannel} from '../app/src/main/assets/web/chat-channel.js';
import {createMobileAgent} from '../app/src/main/assets/web/mobile-agent.js';
import {desktopContext} from '../../public/desktop-agent.js';
import {createInference} from '../../inference.mjs';
import os from 'node:os';
import path from 'node:path';

const signal=()=>new AbortController().signal;
const body={text:'你好',character:'plana',history:[]};
const answer={reply:'老师，您好。今天也请多关照。',tools:[]};
test('Android settings migrate existing preferences and bound subtitle, scale and initiative values',()=>{
  const s=normalizeSettings({voice:false,font:18,zoom:2.1,subtitleLines:99,subtitleSeconds:1,subtitleTail:-1,proactiveInterval:1,awarenessPollSeconds:0,proactiveCooldown:9999,agentEnabled:'yes'});
  assert.equal(s.voice,false);assert.equal(s.font,18);assert.equal(s.zoom,2.1);assert.equal(s.subtitleLines,8);assert.equal(s.subtitleSeconds,2);assert.equal(s.subtitleTail,0);
  assert.equal(s.proactiveInterval,15);assert.equal(s.awarenessPollSeconds,1);assert.equal(s.proactiveCooldown,1800);assert.equal(s.agentEnabled,false);
});
test('asset preparation includes render repair and the exact current role prompt',()=>{
  const root=new URL('../app/src/main/assets/web/',import.meta.url);
  assert.equal(fs.readFileSync(new URL('shared/render-quality.js',root),'utf8'),fs.readFileSync(new URL('../../public/render-quality.js',import.meta.url),'utf8'));
  assert.equal(JSON.parse(fs.readFileSync(new URL('shared/plana-prompt.json',root))).systemPrompt,fs.readFileSync(new URL('../../prompts/plana.system.md',import.meta.url),'utf8').trim());
});
test('custom channel generates the full role protocol locally and validates without the cloud',async()=>{
  const requests=[];
  const protocol=JSON.stringify({reply:'一。二。',speech:'一。二。',segments:[{reply:'一。',speech:'一。'},{reply:'二。',speech:'二。'}],control:{emotion:'happy',halo:'love'},engagement:{interest:.8,deepDiscussion:true}});
  const run=createChatChannel({config:()=>({channel:'custom',ready:true,model:'deepseek-chat',promptMode:'system',url:'https://private-provider.example/v1',hasApiKey:true}),prompt:async()=>'原作风格提示',network:async(route,input)=>{requests.push({route,input});if(route==='/local-api/chat')return {content:protocol};throw Error('cloud must not be called');}});
  const result=await run({...body,externalReply:'untrusted'},signal());
  assert.equal(result.reply,'一。二。');assert.equal(result.control.halo,'love');assert.equal(result.segments.length,2);assert.equal(result.engagement.interest,.8);
  assert.deepEqual(requests.map(r=>r.route),['/local-api/chat']);
  assert.match(requests[0].input.messages[0].content,/原作风格提示/);assert.match(requests[0].input.messages[0].content,/control/);
  assert.doesNotMatch(JSON.stringify(requests[0]),/private-provider|hasApiKey|apiKey/);
});
test('protocol repair retries once while provider errors do not silently switch to built-in',async()=>{
  let local=0;
  const options={config:()=>({channel:'custom',ready:true,model:'test',promptMode:'task'}),prompt:async()=>'设定'};
  const fixed=JSON.stringify({reply:'老师，我在。',speech:'先生、ここにいます。'});
  const run=createChatChannel({...options,network:async(route,input)=>{
    assert.equal(route,'/local-api/chat');
    local++;if(local===2)assert.match(input.messages.at(-1).content,/未通过应用协议/);
    return {content:local===1?'invalid':fixed};
  }});
  const answer=await run(body,signal());assert.equal(answer.reply,'老师，我在。');assert.equal(local,2);
  let requests=0;const failing=createChatChannel({...options,network:async()=>{requests++;throw Error('API offline');}});
  await assert.rejects(failing(body,signal()),/offline/);assert.equal(requests,1);
});
test('Android reading evidence survives transient failures and expires or clears when access is disabled',async()=>{
  let now=1000,allowed=true,readable=true;const sent=[];
  const agent=createMobileAgent({network:async()=>({observation:{app:'org.example.reader',title:'资料',idleSeconds:0,fullscreen:false,at:now,content:{text:readable?'真实文字':'',status:readable?'readable':'unavailable',source:'android-accessibility',at:now}}}),chat:async input=>{sent.push(input);return answer;},settings:()=>({agentEnabled:true,windowTextEnabled:true}),observationAllowed:()=>allowed,confirm:async()=>true,now:()=>now});
  await agent.chat(body,signal());readable=false;now+=1000;await agent.chat(body,signal());
  assert.equal(sent[1].desktop.previousObservations[0].content.text,'真实文字');assert.equal(sent[1].desktop.observation.content.status,'unavailable');
  assert.match(desktopContext(sent[1].desktop),/Android 手机/);assert.match(desktopContext(sent[1].desktop),/真实文字/);
  now+=600001;await agent.chat(body,signal());assert.equal(sent.at(-1).desktop.previousObservations,undefined);
  allowed=false;await agent.chat(body,signal());assert.equal(sent.at(-1).desktop.observation,undefined);
});
test('phone tool results continue the same task, forbid Windows apps and restrict proactive turns',async()=>{
  const sent=[],executed=[];let round=0;
  const base={network:async(route,value)=>{executed.push(value);return {availableBytes:100};},settings:()=>({agentEnabled:true}),observationAllowed:()=>false,confirm:async()=>true};
  const agent=createMobileAgent({...base,chat:async input=>{sent.push(input);return round++===0?{tools:[{name:'disk_space',args:{}}]}:answer;}});
  assert.equal((await agent.chat(body,signal())).reply,answer.reply);assert.equal(executed.length,1);assert.equal(sent[1].desktop.results[0].ok,true);
  const forbidden=createMobileAgent({...base,chat:async()=>({tools:[{name:'open_app',args:{app:'notepad'}}]})});
  await assert.rejects(forbidden.chat(body,signal()),/不支持/);
  const proactive=createMobileAgent({...base,chat:async()=>({tools:[{name:'open_url',args:{url:'https://example.com'}}]})});
  await assert.rejects(proactive.chat(body,signal(),{proactive:true}),/不支持/);
  assert.equal(executed.length,1);
});
test('unknown platform or fabricated image evidence is rejected by the shared cloud context',()=>{
  assert.throws(()=>desktopContext({platform:'ios',round:0,results:[]}));
  const observation={app:'org.example',title:'标题',idleSeconds:0,fullscreen:false,at:1,content:{text:'内容',status:'readable',source:'screenshot',at:1}};
  assert.throws(()=>desktopContext({platform:'android',round:0,results:[],observation}));
});

test('phone research can search, read and summarize across rounds without opening a browser',async()=>{
  const called=[],sent=[];let round=0;
  const agent=createMobileAgent({settings:()=>({agentEnabled:true}),observationAllowed:()=>false,confirm:async()=>{throw Error('Read-only research should not open an action prompt');},network:async(route,call)=>{called.push(call.name);return call.name==='search_web'?{results:[{url:'https://example.com',title:'资料'}]}:{text:'已读取的公开文字'};},chat:async input=>{sent.push(input);round++;return round===1?{tools:[{name:'search_web',args:{query:'资料'}}]}:round===2?{tools:[{name:'read_web',args:{url:'https://example.com'}}]}:answer;}});
  assert.equal((await agent.chat(body,signal())).reply,answer.reply);assert.deepEqual(called,['search_web','read_web']);
  assert.equal(sent[2].desktop.results[1].data.text,'已读取的公开文字');
});

test('a model failure after a phone operation preserves the completed result',async()=>{
  let calls=0;
  const agent=createMobileAgent({settings:()=>({agentEnabled:true}),observationAllowed:()=>false,confirm:async()=>true,network:async()=>({availableBytes:100}),chat:async()=>{if(calls++)throw Error('offline');return {tools:[{name:'disk_space',args:{}}]};}});
  assert.match((await agent.chat(body,signal())).reply,/查询存储已完成/);
});

test('cloud validates an Android external reply without calling a second model',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'plana-android-protocol-'));
  try{
    const service=createInference(root,{fetchImpl:async()=>{throw Error('Must not call cloud text model');}});
    const externalReply=JSON.stringify({reply:'老师，我在这里。需要时请叫我。',speech:'先生、ここにいます。必要なら呼んでください。',segments:[{reply:'老师，我在这里。',speech:'先生、ここにいます。'},{reply:'需要时请叫我。',speech:'必要なら呼んでください。'}],engagement:{interest:.45,deepDiscussion:false},control:{emotion:'happy',halo:'love',actions:['blink']},tools:[]});
    const result=await service.chat({...body,desktop:{platform:'android',round:0,budget:4,results:[],capabilities:['time','system_info','current_context']},externalReply},signal());
    assert.equal(result.control.halo,'love');assert.equal(result.segments.length,2);assert.deepEqual(result.tools,[]);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
