const $=id=>document.getElementById(id);

export function createExtras({getSettings,patch,onChat}){
  const media=matchMedia('(prefers-color-scheme: dark)');
  function applyTheme(){
    const s=getSettings();
    const theme=s.theme==='system'?(media.matches?'dark':'light'):s.theme;
    document.documentElement.dataset.theme=theme==='dark'?'dark':'light';
    const meta=document.querySelector('meta[name="theme-color"]');
    if(meta)meta.setAttribute('content',theme==='dark'?'#0f1522':'#f1f5fc');
  }
  media.addEventListener('change',()=>{if(getSettings().theme==='system')applyTheme();});

  const fx=$('fx'),ctx=fx.getContext('2d');
  let particles=[],frame=0;
  function resize(){fx.width=innerWidth*devicePixelRatio;fx.height=innerHeight*devicePixelRatio;ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0);}
  resize();addEventListener('resize',resize);
  function draw(){
    frame=0;ctx.clearRect(0,0,innerWidth,innerHeight);
    const now=performance.now();
    particles=particles.filter(p=>now<p.end);
    for(const p of particles){
      const t=(now-p.start)/(p.end-p.start);
      if(p.kind==='ring'){
        const radius=6+(p.size-6)*t;ctx.globalAlpha=(1-t)*.55;ctx.strokeStyle=p.color;ctx.lineWidth=2;
        ctx.beginPath();ctx.arc(p.x,p.y,radius,0,Math.PI*2);ctx.stroke();
      }else{
        const radius=Math.max(.4,p.size*(1-t));ctx.globalAlpha=(1-t)*.8;ctx.fillStyle=p.color;
        ctx.beginPath();ctx.arc(p.x,p.y,radius,0,Math.PI*2);ctx.fill();
      }
    }
    ctx.globalAlpha=1;
    if(particles.length)frame=requestAnimationFrame(draw);
  }
  function kick(){if(!frame)frame=requestAnimationFrame(draw);}
  function click(x,y){
    if(!getSettings().clickEffect)return;
    const now=performance.now();const color=getComputedStyle(document.documentElement).getPropertyValue('--fx-color').trim()||'#5878b3';
    particles.push({kind:'ring',x,y,size:48,start:now,end:now+420,color});
    if(particles.length>80)particles.splice(0,particles.length-80);kick();
  }
  function trail(x,y){
    if(!getSettings().dragEffect)return;
    const now=performance.now();const color=getComputedStyle(document.documentElement).getPropertyValue('--fx-color').trim()||'#5878b3';
    particles.push({kind:'dot',x,y,size:2.7,start:now,end:now+300,color});
    if(particles.length>120)particles.splice(0,particles.length-120);kick();
  }

  const startupEl=$('startup'),startupImage=$('startup-image'),startupText=$('startup-text');
  function showStartup(){
    if(!getSettings().startupAnimation)return {complete(){}};
    startupImage.src='/assets/startup-connecting.png';startupImage.hidden=false;
    startupText.textContent='正在唤醒普拉娜…';startupEl.hidden=false;
    return {complete(){
      startupImage.src='/assets/startup-complete.png';startupText.textContent='连接完成';
      setTimeout(()=>{startupEl.classList.add('leaving');setTimeout(()=>{startupEl.hidden=true;startupEl.classList.remove('leaving');},450);},900);
    }};
  }

  const standby=$('standby'),standbyImage=$('standby-image'),standbyHint=$('standby-hint');
  let resting=false,idleTimer=0,taps=0,tapLast=0;
  function busy(){return !!document.querySelector('dialog[open]')||!$('composer').hidden;}
  function scheduleIdle(){
    clearTimeout(idleTimer);idleTimer=0;
    const s=getSettings();if(!s.standbyEnabled||resting||s.standbyMinutes<=0)return;
    idleTimer=setTimeout(()=>{if(!busy()&&!resting)enterStandby();},s.standbyMinutes*60000);
  }
  function touch(){if(resting)return;scheduleIdle();}
  function enterStandby(){
    if(resting||!getSettings().standbyEnabled)return false;
    resting=true;taps=0;standbyImage.src='/assets/standby/character.png';standbyImage.hidden=false;
    standbyHint.textContent='点击 5 次或发送消息，叫醒普拉娜';standby.hidden=false;
    return true;
  }
  function leaveStandby(){
    if(!resting)return;resting=false;taps=0;standby.hidden=true;scheduleIdle();
  }
  standby.addEventListener('pointerdown',event=>{
    event.preventDefault();event.stopPropagation();
    const now=performance.now();
    taps=now-tapLast<1500?taps+1:1;tapLast=now;
    if(taps>=5){leaveStandby();return;}
    standby.classList.add('shake');setTimeout(()=>standby.classList.remove('shake'),300);
  });

  const menu=$('quick-menu'),items=$('quick-items');
  function closeMenu(){if(menu.open)menu.close();}
  function toggleItem(label,key){
    const on=!!getSettings()[key];
    const button=document.createElement('button');button.type='button';button.className=on?'on':'';
    button.textContent=`${label} · ${on?'开':'关'}`;
    button.onclick=()=>{patch({[key]:!on});closeMenu();};
    return button;
  }
  function actionItem(label,run){
    const button=document.createElement('button');button.type='button';button.textContent=label;
    button.onclick=()=>{closeMenu();run();};return button;
  }
  function openMenu(){
    items.replaceChildren(
      toggleItem('对话语音','voice'),toggleItem('点击原声','touchVoice'),toggleItem('显示字幕','subtitles'),
      toggleItem('点击特效','clickEffect'),toggleItem('拖动拖尾','dragEffect'),toggleItem('窗边小憩','standbyEnabled'),
      actionItem(resting?'叫醒普拉娜':'小憩一下',()=>{resting?leaveStandby():enterStandby();}),
      actionItem('放大角色',()=>patch({zoom:Math.min(3,Math.round((getSettings().zoom+.1)*100)/100)})),
      actionItem('缩小角色',()=>patch({zoom:Math.max(.3,Math.round((getSettings().zoom-.1)*100)/100)})),
      actionItem('打开聊天',onChat),
      actionItem('打开设置',()=>$('settings-open').click())
    );
    menu.showModal();
  }
  $('quick-close').onclick=closeMenu;
  menu.addEventListener('click',event=>{if(event.target===menu)closeMenu();});

  function shortcut(name){
    if(name==='chat')onChat();
    else if(name==='standby')enterStandby();
    else if(name==='settings')$('settings-open').click();
    else if(name==='overlay')$('overlay-start').click();
  }
  function update(){
    applyTheme();scheduleIdle();
    if(!getSettings().standbyEnabled)leaveStandby();
    if(!getSettings().clickEffect&&!getSettings().dragEffect)particles=[];
  }
  return {applyTheme,touch,click,trail,showStartup,enterStandby,leaveStandby,isResting:()=>resting,openMenu,closeMenu,shortcut,update};
}
