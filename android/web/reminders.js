const KEY='plana-reminders-v1';
const REPEAT_WINDOW=5*60*1000;
const pad=n=>String(n).padStart(2,'0');
const dayKey=t=>{const d=new Date(t);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;};
const clock=d=>`${pad(d.getHours())}:${pad(d.getMinutes())}`;
export function reminderLabel(row){
  if(row.daily)return `每天 ${row.time}`;
  const d=new Date(row.at);
  return `${d.getMonth()+1}月${d.getDate()}日 ${clock(d)}`;
}
function readRows(){
  try{
    const value=JSON.parse(localStorage.getItem(KEY)||'[]');
    if(!Array.isArray(value))return [];
    return value.filter(r=>r&&typeof r.id==='string'&&typeof r.title==='string'&&r.title.trim()&&(r.daily?/^\d{2}:\d{2}$/.test(r.time):Number.isFinite(r.at))).map(r=>({id:r.id,title:r.title.slice(0,80),daily:!!r.daily,time:r.daily?r.time:undefined,at:r.daily?undefined:r.at,voice:r.voice!==false,last:typeof r.last==='string'?r.last:undefined})).slice(0,64);
  }catch{return [];}
}
export function createReminders({getSettings, deliver, notify, onChange}){
  let rows=readRows(), retryAt=new Map();
  const save=()=>{localStorage.setItem(KEY,JSON.stringify(rows));onChange?.(rows);};
  function dueAt(row, now){
    if(row.daily){
      const [h,m]=row.time.split(':').map(Number);
      const d=new Date(now);d.setHours(h,m,0,0);
      const due=d.getTime();
      return now>=due&&now-due<=REPEAT_WINDOW?due:null;
    }
    return now>=row.at?row.at:null;
  }
  function tick(now=Date.now()){
    if(!getSettings().remindersEnabled)return;
    let changed=false;
    for(const row of [...rows]){
      const due=dueAt(row,now);
      if(due===null)continue;
      if(row.daily&&row.last===dayKey(now))continue;
      const retry=retryAt.get(row.id)||0;
      if(now<retry)continue;
      let accepted=false;
      try{accepted=deliver(row)!==false;}catch{accepted=false;}
      if(!accepted){retryAt.set(row.id,now+30000);continue;}
      retryAt.delete(row.id);
      if(row.daily)row.last=dayKey(now);
      else rows=rows.filter(r=>r.id!==row.id);
      changed=true;
      try{notify?.(row);}catch{}
    }
    if(changed)save();
  }
  function add({title,daily,time,at,voice=true}){
    const row={id:`r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`,title:String(title||'').trim().slice(0,80),daily:!!daily,voice:voice!==false};
    if(!row.title)throw Error('请填写提醒内容');
    if(row.daily){if(!/^\d{2}:\d{2}$/.test(time||''))throw Error('请填写每天提醒的时间');row.time=time;}
    else{if(!Number.isFinite(at))throw Error('请填写提醒时间');row.at=at;}
    if(rows.length>=64)throw Error('提醒最多保存 64 条');
    rows.push(row);save();return row;
  }
  function remove(id){rows=rows.filter(r=>r.id!==id);save();}
  function list(){return rows.map(r=>({...r}));}
  return {tick,add,remove,list};
}
export function parseReminder(text, now=Date.now()){
  const raw=String(text||'').trim();
  if(!raw||!/提醒|叫我|记得/.test(raw))return null;
  let rest=raw;
  const daily=/每天/.test(raw);
  rest=rest.replace(/每天|提醒我|叫我|记得提醒我|记得/g,' ').replace(/\s+/g,' ').trim();
  const rel=/(\d+)\s*(分钟|小时)(?:后|之后|以后)/.exec(rest);
  if(rel){
    const n=Number(rel[1]);const ms=n*(rel[2]==='小时'?3600000:60000);
    const title=rest.replace(rel[0],'').replace(/[，,。！!？?]/g,' ').replace(/\s+/g,' ').trim();
    if(!title||n<1||n>60*24*30)return null;
    return {title,daily:false,at:now+ms,voice:true};
  }
  const abs=/(今天|明天|后天)?\s*(上午|下午|中午|晚上|早上)?\s*(\d{1,2})\s*(?:点|时|:|：)\s*(\d{1,2})?\s*(半)?/.exec(rest);
  if(abs){
    let hour=Number(abs[3]),minute=abs[5]?30:Number(abs[4]||0);
    if(hour>23||minute>59)return null;
    if(abs[2]==='下午'||abs[2]==='晚上'){if(hour<12)hour+=12;}
    if(abs[2]==='中午'&&hour<11)hour+=12;
    const title=rest.replace(abs[0],'').replace(/[，,。！!？?]/g,' ').replace(/\s+/g,' ').trim();
    if(!title)return null;
    if(daily)return {title,daily:true,time:`${pad(hour)}:${pad(minute)}`,voice:true};
    const d=new Date(now);d.setHours(hour,minute,0,0);
    if(abs[1]==='明天')d.setDate(d.getDate()+1);
    if(abs[1]==='后天')d.setDate(d.getDate()+2);
    if(!abs[1]&&d.getTime()<=now)d.setDate(d.getDate()+1);
    return {title,daily:false,at:d.getTime(),voice:true};
  }
  return null;
}
