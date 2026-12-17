const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('fs'),path=require('path'),http=require('http'),os=require('os'),assert=require('assert/strict');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'plana-android-smoke-')));
app.whenReady().then(async()=>{
 let server,window;
 try{
  const root=path.resolve(__dirname,'../app/src/main/assets/web'),out=path.resolve(__dirname,'../../test-output');
  server=http.createServer((req,res)=>{const file=path.join(root,decodeURIComponent(req.url.split('?')[0]));if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.ogg':'audio/ogg'})[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const wav=Buffer.alloc(44+Math.floor(22050*.45)*2);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(22050,24);wav.writeUInt32LE(44100,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);for(let i=44;i<wav.length;i+=2)wav.writeInt16LE(Math.round(Math.sin((i-44)/2/22050*2*Math.PI*330)*7000),i);
  let feedback,uploadedLogs,diagnostics=[],commands=[],cancelled=[],requests=[],delayChat=false,failChat=false,failTts=false,logLimited=false;
  let phoneTime=Date.now(),api={channel:'cloud',url:'',model:'',promptMode:'system',hasApiKey:false,ready:false};
  ipcMain.on('mobile-clock',event=>{event.returnValue=phoneTime;});
  ipcMain.on('mobile-log',(_e,value)=>diagnostics.push(value));
  ipcMain.on('mobile-cancel',(_e,id)=>cancelled.push(id));ipcMain.on('mobile-command',(_e,value)=>commands.push(value));
  ipcMain.on('mobile-request',async(event,{id,route,body})=>{
   requests.push({id,route,body});let value,error;
   if(route==='/api/inference/config')value={chatReady:true};
   else if(route==='/local/device/settings')value={accessibility:true};
   else if(route==='/local/device/context')value={observation:{app:'org.example.reader',title:'测试资料',fullscreen:false,idleSeconds:0,at:phoneTime,content:{status:'readable',text:'这里是实际提供的可见文字',source:'android-accessibility',at:phoneTime}}};
   else if(route==='/local-api/settings'){
    if(body){const {apiKey,...safe}=body;api={...api,...safe,...(apiKey!==undefined?{hasApiKey:Boolean(apiKey)}:{})};api.ready=api.channel==='custom'&&Boolean(api.url&&api.model);}
    value=api;
   }
   else if(route==='/local-api/chat'){
    const request=JSON.stringify(body),desktop=request.includes('"desktop"'),proactive=request.includes('"proactive":true');
    value={content:JSON.stringify({reply:'老师，您好。今天也请多关照。',speech:'先生、こんにちは。今日もよろしくお願いします。',control:{emotion:'happy',intensity:.6,halo:'love',actions:['blink']},...(desktop?{tools:[],...(proactive?{quiet:false}:{})}:{})})};
   }
   else if(route==='/local-api/vision')value={channel:'cloud',url:'',model:'',hasApiKey:false,ready:false};
   else if(route==='/local-api/speech')value={channel:'cloud',mode:'openai',url:'',model:'',voice:'',speed:1,referenceAudio:'',referenceText:'',referenceLanguage:'ja',textLanguage:'ja',hasApiKey:false,ready:false};
   else if(route==='/local/device/state')value={autoStart:false,version:'0.3.9'};
   else if(route==='/local/device/update/check')value={available:false,message:'已是最新版本'};
   else if(route==='/local/device/speech')value={audio:wav.toString('base64')};
   else if(route==='/api/chat'){if(delayChat)await new Promise(r=>setTimeout(r,1200));if(failChat)error='测试连接失败';else value={reply:'老师，您好。今天也请多关照。',speech:'先生、こんにちは。今日もよろしくお願いします。',segments:[{reply:'老师，您好。',speech:'先生、こんにちは。'},{reply:'今天也请多关照。',speech:'今日もよろしくお願いします。'}],control:{emotion:'happy',intensity:.6,halo:'love',sweat:.4,actions:['blink']}};}
   else if(route==='/api/tts'){if(failTts)error='测试语音失败';else value={audio:wav.toString('base64')};}
   else if(route==='/api/feedback'){feedback=body;value={id:body.requestId,received:true};}
   else if(route==='/api/diagnostics/logs'){if(logLimited)error='每设备每分钟最多上传 3 次、每小时最多 15 次';else{uploadedLogs=body;value={id:body.requestId,received:true};}}
   else if(route==='/api/releases/latest')error='No announcement fixture';
   else error='Unexpected route';
   if(route==='/api/chat'&&body?.desktop&&value)value={...value,tools:[],...(body.desktop.proactive?{quiet:false}:{})};
   if(!event.sender.isDestroyed())await event.sender.executeJavaScript(`window.nativeResult&&nativeResult(${JSON.stringify(id)},${JSON.stringify(value??null)},${JSON.stringify(error??null)})`);
  });
  window=new BrowserWindow({show:false,width:390,height:844,webPreferences:{preload:path.join(__dirname,'smoke-preload.cjs'),sandbox:true,contextIsolation:true,backgroundThrottling:false,offscreen:true,autoplayPolicy:'no-user-gesture-required'}});
  window.webContents.setAudioMuted(true);const errors=[];window.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
  const run=code=>window.webContents.executeJavaScript(code),until=async code=>{const start=Date.now();while(!await run(code)){if(Date.now()-start>15000)throw Error('Wait failed: '+code+'; '+JSON.stringify(errors)+'; initiative='+JSON.stringify(await run('window.mobileDiagnostics?.().initiative'))+'; status='+await run('document.getElementById("status").textContent'));await new Promise(r=>setTimeout(r,50));}};
  await window.loadURL(`http://127.0.0.1:${server.address().port}/index.html`);
  await until('window.mobileDiagnostics&&mobileDiagnostics().connected&&mobileDiagnostics().frameCount>10');
  assert.equal(await run('document.documentElement.scrollWidth<=innerWidth'),true);
  fs.writeFileSync(path.join(out,'android-home.png'),(await window.webContents.capturePage()).toPNG());
  await run(`window.timeline=[];window.subtitles=[];window.rms=[];new MutationObserver(()=>{const t=document.getElementById('bubble').textContent;if(t)subtitles.push(t)}).observe(document.getElementById('bubble'),{childList:true});const create=AudioContext.prototype.createAnalyser;AudioContext.prototype.createAnalyser=function(){const a=create.call(this);window.analyser=a;return a;};for(const name of ['playing','ended'])document.getElementById('audio').addEventListener(name,()=>timeline.push({name,time:performance.now()}));setInterval(()=>{if(!window.analyser)return;const b=new Float32Array(1024);analyser.getFloatTimeDomainData(b);rms.push(Math.sqrt(b.reduce((s,x)=>s+x*x,0)/b.length));},50);document.getElementById('chat-open').click();document.getElementById('message').value='你好';document.getElementById('composer').requestSubmit(document.getElementById('send'));`);
  await until('timeline.length===4&&!mobileDiagnostics().busy');
  assert.equal(await run('document.getElementById("composer").hidden'),true);
  assert.deepEqual(await run('timeline.map(e=>e.name)'),['playing','ended','playing','ended']);
  assert.ok(await run('timeline[2].time-timeline[1].time<300'),'Do not insert the obsolete artificial breath delay');
  assert.ok(await run('Math.max(...rms)>.01'));
  const subtitles=await run('subtitles');assert.ok(subtitles.includes('老师，您好。'));assert.ok(subtitles.includes('今天也请多关照。'));
  assert.equal(requests.filter(r=>r.route==='/api/control').length,0,'Mouth frames must stay local');
  await until('!document.getElementById("bubble").classList.contains("visible")');
  console.log('PASS: rendered character; compact chat auto-hides; paired subtitles and two audible segments without artificial gap; subtitle expires; mouth controls remain local');
  await run(`document.getElementById('settings-open').click();document.getElementById('feedback-title').value='安卓反馈';document.getElementById('feedback-content').value='测试反馈';document.getElementById('feedback').requestSubmit(document.querySelector('#feedback button'));`);
  await until('document.getElementById("feedback-status").textContent.includes("反馈已收到")');assert.equal(feedback.appVersion,'android-0.3.9');assert.equal(feedback.content,'测试反馈');
  await run(`document.getElementById('logs-note').value='无声时上传';document.getElementById('logs-upload').click();`);
  await until('document.getElementById("logs-status").textContent.includes("日志已上传")');assert.equal(uploadedLogs.appVersion,'android-0.3.9');assert.equal(uploadedLogs.note,'无声时上传');assert.equal(uploadedLogs.events[0].event,'app_start');
  logLimited=true;await run('document.getElementById("logs-upload").click()');await until('document.getElementById("logs-status").textContent.includes("每小时最多 15 次")');
  assert.equal(await run('document.getElementById("logs-upload").disabled'),false);
  await run(`document.getElementById('settings-close').click();mobileMode(true);document.getElementById('overlay-menu').click();document.getElementById('locked').click();document.getElementById('settings-close').click();`);
  assert.ok(commands.some(c=>c.name==='lock'&&c.data.value));
  window.setContentSize(240,370);
  await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.equal(await run('document.body.classList.contains("overlay")&&getComputedStyle(document.documentElement).backgroundColor==="rgba(0, 0, 0, 0)"'),true);
  assert.equal(await run('document.documentElement.scrollWidth<=innerWidth'),true);
  fs.writeFileSync(path.join(out,'android-overlay.png'),(await window.webContents.capturePage()).toPNG());
  delayChat=true;await run(`document.getElementById('chat-open').click();document.getElementById('message').value='取消测试';document.getElementById('composer').requestSubmit(document.getElementById('send'));`);
  await until('mobileDiagnostics().busy&&mobileDiagnostics().pending>0');await run('mobilePause()');await until('!mobileDiagnostics().busy');assert.ok(cancelled.length>0);
  assert.equal(await run('document.getElementById("message").value'),'取消测试');
  await run('mobileResume()');
  // Deliver the cancelled native callback late; it must not append history or start speech.
  await new Promise(r=>setTimeout(r,1400));
  assert.equal(await run('document.getElementById("chat-log").children.length'),1);
  assert.equal(await run('timeline.length'),4);
  delayChat=false;failChat=true;
  await run(`document.getElementById('chat-open').click();document.getElementById('message').value='失败后保留';document.getElementById('composer').requestSubmit(document.getElementById('send'));`);
  await until('!mobileDiagnostics().busy&&document.getElementById("status").textContent.includes("测试连接失败")');
  assert.equal(await run('document.getElementById("message").value'),'失败后保留');
  assert.deepEqual(errors,[]);
  assert.ok(diagnostics.some(d=>d.event==='web_ready'));assert.ok(diagnostics.some(d=>d.event==='audio_playing'));assert.ok(diagnostics.some(d=>d.event==='app_pause'));
  assert.equal(JSON.stringify(diagnostics).includes('失败后保留'),false);
  console.log('PASS: feedback, overlay controls, cancellation preserves input, late callback ignored, failed request preserves input; no uncaught renderer errors');
  failChat=false;window.setContentSize(390,844);await run('mobileMode(false)');
  await run(`document.getElementById('settings-open').click();document.getElementById('voice').checked=false;document.getElementById('voice').dispatchEvent(new Event('change'));
    document.getElementById('api-channel').value='custom';document.getElementById('api-url').value='https://fixture.example/v1';document.getElementById('api-model').value='deepseek-chat';document.getElementById('api-key').value='synthetic-test-key';document.getElementById('api-form').requestSubmit(document.querySelector('#api-form button'));`);
  await until('document.getElementById("api-status").textContent.includes("已保存")&&mobileDiagnostics().connected');
  assert.equal(await run('document.getElementById("api-key").value'),'');
  await run(`document.querySelector('[data-page="connection"]').click()`);
  fs.writeFileSync(path.join(out,'android-settings-020.png'),(await window.webContents.capturePage()).toPNG());
  await run(`document.getElementById('settings-close').click();document.getElementById('chat-open').click();document.getElementById('message').value='自定义通道';document.getElementById('composer').requestSubmit(document.getElementById('send'));`);
  await until('!mobileDiagnostics().busy&&document.getElementById("chat-log").children.length===2');
  const custom=requests.find(r=>r.route==='/local-api/chat');assert.equal(custom.body.model,'deepseek-chat');assert.match(custom.body.messages[0].content,/segments/);
  assert.equal(requests.some(r=>r.route==='/api/chat'&&typeof r.body.externalReply==='string'),false);
  assert.match(await run('document.getElementById("chat-log").textContent'),/老师，您好。今天也请多关照。/);
  assert.equal(JSON.stringify(requests.filter(r=>r.route.startsWith('/api/'))).includes('synthetic-test-key'),false);
  await run(`document.getElementById('settings-open').click();for(const id of ['agent-enabled','awareness-enabled','window-text','proactive-enabled'])document.getElementById(id).checked=true;document.getElementById('proactive-voice').checked=false;document.getElementById('check-seconds').value=15;document.getElementById('cooldown-seconds').value=60;document.getElementById('proactive-enabled').dispatchEvent(new Event('change'));document.getElementById('settings-close').click();mobileMode(true);`);
  phoneTime=Date.now();await run(`window.testNow=${phoneTime};Date.now=()=>window.testNow;mobileResume()`);
  await new Promise(r=>setTimeout(r,1100));
  phoneTime+=21000;await run(`window.testNow=${phoneTime}`);
  await new Promise(r=>setTimeout(r,1100));phoneTime+=10000;await run(`window.testNow=${phoneTime}`);
  await until('mobileDiagnostics().initiative.unanswered===1&&!mobileDiagnostics().busy');
  phoneTime+=61000;await run(`window.testNow=${phoneTime}`);
  await until('mobileDiagnostics().initiative.waitingForReply&&!mobileDiagnostics().busy');
  const checks=await run('mobileDiagnostics().initiative.checks');
  phoneTime+=3600000;await run(`window.testNow=${phoneTime};mobileResume()`);await new Promise(r=>setTimeout(r,1200));
  assert.equal(await run('mobileDiagnostics().initiative.checks'),checks);
  assert.equal(await run('mobileDiagnostics().initiative.nextCheckSeconds'),null);
  await run(`document.getElementById('chat-open').click();document.getElementById('message').value='我在呢';document.getElementById('composer').requestSubmit(document.getElementById('send'));`);
  await until('!mobileDiagnostics().busy&&mobileDiagnostics().initiative.unanswered===0');
  assert.equal(await run('mobileDiagnostics().initiative.waitingForReply'),false);
  assert.ok(requests.some(r=>r.route==='/local-api/chat'&&JSON.stringify(r.body.messages).includes('"proactive":true')));
  assert.deepEqual(errors,[]);
  console.log('PASS: custom API form, bundled role protocol, no key in cloud payload, Android awareness, two unanswered initiatives stay quiet until actual user chat');
  failTts=true;
  await run(`document.getElementById('settings-open').click();document.getElementById('voice').checked=true;document.getElementById('voice').dispatchEvent(new Event('change'));document.getElementById('settings-close').click();document.getElementById('chat-open').click();document.getElementById('message').value='音频失败保留字幕';document.getElementById('composer').requestSubmit(document.getElementById('send'));`);
  await until('!mobileDiagnostics().busy&&document.getElementById("status").textContent.includes("测试语音失败")');
  assert.equal(await run('document.getElementById("bubble").hidden'),false);
  assert.equal(await run('document.getElementById("bubble").textContent'),'老师，您好。今天也请多关照。');
  assert.deepEqual(errors,[]);
  console.log('PASS: audio focus does not cancel chat; TTS failure retains readable reply subtitle');
  window.destroy();server.closeAllConnections();server.close();app.exit(0);
 }catch(e){console.error(e.stack);window?.destroy();server?.closeAllConnections();server?.close();app.exit(1);}
});
