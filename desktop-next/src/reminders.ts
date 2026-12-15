import {goodMeaning,type ReminderMeaning} from './reminder-model.ts';
export type Kind='auto'|'study'|'rest'|'water'|'meeting'|'sleep'|'deadline'|'general';
export type Reminder={id:string;title:string;kind:Kind;custom:string;when:string;daily:boolean;voice:boolean;last:number;lastDay?:string;dueAt?:number;delivery?:{start:number;shownSlot:number;shownAt?:number};meaning?:ReminderMeaning};
const KEY='plana-reminders-v1';
export const kinds:Record<Kind,string>={auto:'按内容选择',study:'学习',rest:'休息',water:'喝水',meeting:'会议 / 上课',sleep:'睡觉',deadline:'截止 / 提交',general:'其他'};
const empty:Reminder[]=[];
let cached=empty;let raw:string|null|undefined;
const listeners=new Set<()=>void>();
export function isKind(x:unknown):x is Kind{return typeof x==='string'&&Object.hasOwn(kinds,x);}
export function reminderAt(when:string){return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(when)?new Date(when).getTime():NaN;}
export function asLocalInput(date:Date,seconds=false){
 const n=(v:number)=>String(v).padStart(2,'0');
 return `${date.getFullYear()}-${n(date.getMonth()+1)}-${n(date.getDate())}T${n(date.getHours())}:${n(date.getMinutes())}${seconds&&date.getSeconds()?":"+n(date.getSeconds()):""}`;
}
export function scheduledReminderAt(r:Pick<Reminder,"when"|"daily"|"dueAt">){return !r.daily&&Number.isFinite(r.dueAt)?r.dueAt!:reminderAt(r.when);}
export function reminderReceipt(when:string,daily:boolean){
 return '已设好 · '+(daily?'每天 '+when.slice(11):when.replace('T',' '));
}
export function decodeReminders(data:string|null):Reminder[]{
 if(!data)return empty;
 try{
  const list:unknown=JSON.parse(data);
  if(!Array.isArray(list))return empty;
  const ids=new Set<string>();
  return list.filter((r):r is Reminder=>{
   if(!r||typeof r.id!=='string'||r.id.length>64||ids.has(r.id)||typeof r.title!=='string'||!r.title.trim()||r.title.length>80||
      !isKind(r.kind)||typeof r.custom!=='string'||r.custom.length>120||typeof r.when!=='string'||!Number.isFinite(reminderAt(r.when))||
      typeof r.daily!=='boolean'||typeof r.voice!=='boolean'||!Number.isFinite(r.last)||r.last<0)return false;
   ids.add(r.id);return true;
  }).slice(0,64).map(r=>{
   r={...r};
   if(!r.daily||!r.last||typeof r.lastDay!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(r.lastDay))delete r.lastDay;
   if(r.daily||!Number.isSafeInteger(r.dueAt)||(r.dueAt??0)<=0||Math.abs(r.dueAt??0)>8.64e15)delete r.dueAt;
   const delivery=r.delivery;
   if(!r.last||!delivery||!Number.isSafeInteger(delivery.start)||delivery.start<r.last||
      (r.daily&&(!r.lastDay||delivery.start!==r.last))||
      !Number.isInteger(delivery.shownSlot)||delivery.shownSlot< -1||delivery.shownSlot>=REMINDER_WINDOW_MS/REMINDER_REPEAT_MS)delete r.delivery;
   else if(delivery.shownAt!==undefined&&(delivery.shownSlot<0||!Number.isSafeInteger(delivery.shownAt)||
      delivery.shownAt<delivery.start+delivery.shownSlot*REMINDER_REPEAT_MS||delivery.shownAt>=delivery.start+REMINDER_WINDOW_MS))delete delivery.shownAt;
   if(r.meaning===undefined||goodMeaning(r.meaning))return r;
   const {meaning:_,...legacy}=r;return legacy;
  });
 }catch{return empty;}
}
export function readReminders(){
 try{const stored=localStorage.getItem(KEY);if(raw!==stored){raw=stored;cached=decodeReminders(stored);}return cached;}
 catch{return empty;}
}
export function saveReminders(rows:Reminder[]){
 const stored=JSON.stringify(rows);
 localStorage.setItem(KEY,stored);
 raw=stored;cached=rows;
 listeners.forEach(fn=>fn());
}
export const subscribeReminders=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};};

type Style=Exclude<Kind,'auto'>|'meal'|'exercise'|'parcel'|'wake'|'reply';
const matchers:Array<[Style,RegExp]>=[
 ['deadline',/提交|截止|交付|交作业|交论文|交稿|deadline|due|締切/i],
 ['meeting',/会议|开会|班会|上课|面试|meeting|interview|授業/i],
 ['water',/喝水|饮水|補水|补水|水分|hydrate/i],
 ['sleep',/睡觉|睡眠|就寝|熄灯|bedtime|寝る/i],
 ['wake',/起床|叫醒|起き|wake.?up/i],
 ['parcel',/快递|快遞|包裹|取件|宅配|parcel/i],
 ['reply',/回消息|回邮件|回复|回覆|回信|打电话|返信|reply/i],
 ['exercise',/锻炼|鍛鍊|运动|健身|跑步|散步|運動|workout/i],
 ['meal',/吃饭|吃飯|午饭|午餐|晚饭|晚餐|早餐|早饭|お昼|ご飯|lunch|dinner/i],
 ['rest',/休息|活动一下|休憩|拉伸|break|stretch/i],
 ['study',/学习|作业|复习|練習|练习|自习|背单词|代码|编程|study|勉強/i]
];
const lines:Record<Style,(title:string)=>[string,string]>={
 study:t=>[`老师，来做「${t}」吧。先从手边的一小步开始。`,`先生、「${t}」を始めましょう。まずは、できるところから。`],
 rest:t=>[`老师，该「${t}」了。先停一停，回来再继续。`,`先生、「${t}」の時間です。いったん手を止めて、ひと息つきましょう。`],
 water:t=>[`老师，别忘了「${t}」。先喝一小口吧。`,`先生、「${t}」と決めていましたね。まずは一口どうぞ。`],
 meeting:t=>[`老师，「${t}」快开始了。该准备过去了。`,`先生、「${t}」の時間です。そろそろ準備をしましょう。`],
 sleep:t=>[`老师，该「${t}」了。剩下的明天再做，晚安。`,`先生、「${t}」の時間ですよ。続きは明日にして、おやすみなさい。`],
 deadline:t=>[`老师，「${t}」到点了。最后核对一下再提交。`,`先生、「${t}」の時間です。出し忘れがないか、最後に確認しましょう。`],
 meal:t=>[`老师，先「${t}」吧。手头的事可以吃完再接着做。`,`先生、「${t}」の時間です。手を休めて、先に食事にしましょう。`],
 exercise:t=>[`老师，该「${t}」了。先慢慢活动一下吧。`,`先生、「${t}」を始めましょう。まずは、ゆっくり体を動かしてください。`],
 parcel:t=>[`老师，记得「${t}」。出门前看一眼取件码。`,`先生、「${t}」を忘れずに。出かける前に、受け取り番号を確認してください。`],
 wake:t=>[`老师，「${t}」的时间到了。早上好。`,`先生、「${t}」の時間です。おはようございます。`],
 reply:t=>[`老师，之前约好了要「${t}」。现在方便就处理一下吧。`,`先生、「${t}」の予定でしたね。今なら、ひとつ片付けられそうです。`],
 general:t=>{
  const shapes:Array<[string,string]>=[
   [`老师，别忘了「${t}」。到你设的时间了。`,`先生、「${t}」を忘れずに。そろそろ取りかかりましょう。`],
   [`老师，之前留的「${t}」到点了。接下来先做这个吧。`,`先生、次は「${t}」です。今のうちに済ませておきましょう。`],
   [`老师，提醒一下：您现在要「${t}」。`,`先生、予定していた「${t}」の時間ですよ。`]
  ];
  return shapes[Array.from(t).reduce((n,c)=>(n*31+c.codePointAt(0)!)>>>0,0)%shapes.length];
 }
};
const japaneseNames=new Map([
 ['喝水','水を飲む'],['喝口水','水を飲む'],['补水','水分補給'],['休息','休憩'],['休息一下','休憩'],['睡觉','就寝'],['起床','起床'],['午饭','お昼ごはん'],['吃午饭','お昼ごはん'],['吃饭','食事'],['跑步','ランニング'],
 ['复习英语','英語の復習'],['听日语广播','日本語のラジオを聴く'],['背单词','英単語の復習'],['论文提交','論文の提出'],['交作业','課題の提出'],['取快递','荷物の受け取り']
]);
export type ReminderSpeechLanguage='ja'|'auto';
export function reminderLine(r:Pick<Reminder,'title'|'kind'|'custom'>):{caption:string;voice:string;language:ReminderSpeechLanguage}{
 const custom=r.custom.trim();
 if(custom)return {caption:custom,voice:custom,language:'ja'};
 const title=r.title.trim().replace(/\s+/g,' ').replace(/[「」]/g,'').trim()||'待办事项';
 const style=r.kind==='auto'?(matchers.find(([,rx])=>rx.test(title))?.[0]??'general'):r.kind;
 const localized=japaneseNames.get(title);
 const speechTitle=localized??title;
 const language=localized||/[ぁ-ゖゔァ-ヺ]/u.test(title)?'ja':'auto';
 // Preserve unknown task names verbatim: the configured voice may support mixed languages.
 return {caption:lines[style](title)[0],voice:lines[style](speechTitle)[1],language};
}
const localDay=(time:number)=>asLocalInput(new Date(time)).slice(0,10);
export function occurrence(r:Reminder,now:number){
 const start=scheduledReminderAt(r);
 if(!Number.isFinite(start)||now<start)return null;
 if(!r.daily)return r.last===0?start:null;
 const d=new Date(now);
 const [h,m,s=0]=r.when.slice(11).split(':').map(Number);
 d.setHours(h,m,s,0);
 if(+d>now){d.setDate(d.getDate()-1);d.setHours(h,m,s,0);}
 const previousDay=r.lastDay||(r.last?localDay(r.last):undefined);
 return +d>=start&&+d>r.last&&(!previousDay||localDay(+d)>previousDay)?+d:null;
}

// "last" reserves an occurrence. Only shown() acknowledges an actual display.
// A daily row without delivery is finished for lastDay (also true of legacy rows).
const withoutDelivery=({delivery:_,...row}:Reminder):Reminder=>row;
export const REMINDER_REPEAT_MS=30000;
export const REMINDER_WINDOW_MS=5*60000;
type Active={row:Reminder;at:number;start:number;slot:number;shownAt?:number;attempt?:Due};
type Due={row:Reminder;deadline:number;slot:number;shownAt?:number};
export const stillDue=(r:Reminder,d:Due)=>r.id===d.row.id&&sameSchedule(r,d.row)&&r.last===d.row.last&&r.delivery?.start===d.row.delivery?.start&&r.title===d.row.title&&r.kind===d.row.kind&&r.voice===d.row.voice&&r.custom===d.row.custom&&JSON.stringify(r.meaning)===JSON.stringify(d.row.meaning);
const slotTime=(d:Due)=>d.deadline-REMINDER_WINDOW_MS+d.slot*REMINDER_REPEAT_MS;
const sameSchedule=(a:Reminder,b:Reminder)=>a.when===b.when&&a.daily===b.daily&&a.dueAt===b.dueAt;
export class ReminderRepeats{
 private active=new Map<string,Active>();
 private dismissed=new Map<string,Active>();
 get pending(){return [...this.active.values()].some(x=>x.slot>=0);}
 private removeDismissed(rows:Reminder[],persist:(next:Reminder[])=>void){
  if(!this.dismissed.size)return rows;
  let dirty=false;
  const next=rows.flatMap(r=>{
   const x=this.dismissed.get(r.id);
   if(!x||r.last!==x.at||r.delivery?.start!==x.start||!sameSchedule(r,x.row))return [r];
   dirty=true;
   return r.daily?[withoutDelivery(r)]:[];
  });
  if(dirty)persist(next);
  this.dismissed.clear();
  return next;
 }
 dismiss(rows?:Reminder[],persist?:(next:Reminder[])=>void){
  let stopped=false;
  for(const [id,x] of this.active){
   if(x.slot<0)continue; // Queued sibling.
   // Cancel the in-flight attempt, not an unseen occurrence. Leaving its
   // reservation in storage allows the next idle tick to retry the same slot.
   this.active.delete(id);
   if(x.shownAt===undefined&&(x.row.delivery?.shownSlot??-1)<0)continue;
   this.dismissed.set(id,x);
   stopped=true;
  }
  if(rows&&persist)this.removeDismissed(rows,persist);
  return stopped;
 }
 shown(due:Due[],rows:Reminder[],persist:(next:Reminder[])=>void,now=0){
  const delivered=new Map(due.map(x=>[x.row.id,x]));
  let dirty=false;
  const next=rows.map(r=>{
   const d=delivered.get(r.id),active=this.active.get(r.id);
   // The interrupted attempt and its retry may share the same slot.
   if(!d||!active||active.attempt!==d||!r.delivery||!stillDue(r,d)||active.start!==r.delivery.start||
      active.slot!==d.slot||r.delivery.shownSlot>=d.slot||now>=d.deadline)return r;
   active.shownAt=Math.max(slotTime(d),now);
   dirty=true;
   return {...r,delivery:{...r.delivery,shownSlot:d.slot,shownAt:active.shownAt}};
  });
  if(dirty)persist(next);
 }
 pulse(rows:Reminder[],now:number,available:boolean,persist:(next:Reminder[])=>void,limit=Infinity):Due[]{
  rows=this.removeDismissed(rows,persist);
  const next:Reminder[]=[];
  const active=new Map<string,Active>();
  let dirty=false;
  for(let row of rows){
   const prev=this.active.get(row.id);
   if(!row.daily){
    // Pin legacy pending reminders in the current zone at first load.
    if(!row.last&&row.dueAt===undefined){const at=scheduledReminderAt(row);if(Number.isFinite(at)){row={...row,dueAt:at};dirty=true;}}
    const at=scheduledReminderAt(row);
    let state=row.delivery;
    if(row.last&&!state){dirty=true;continue;}
    if(state&&now>=state.start+REMINDER_WINDOW_MS){
     if(state.shownSlot>=0){dirty=true;continue;}
     // It never appeared (sleep, interrupted TTS, etc.). Give it a fresh window when ready.
     if(available)state=undefined;
    }
    if(!state&&available&&Number.isFinite(at)&&now>=at){
     const start=now>=at+REMINDER_WINDOW_MS||row.last?now:at;
     state={start,shownSlot:-1};row={...row,last:at,delivery:state};dirty=true;
    }
   }else{
    // Unlike one-offs, a missed daily occurrence never opens a late window.
    if(row.delivery&&now>=row.delivery.start+REMINDER_WINDOW_MS){
     row=withoutDelivery(row);dirty=true;
    }
    if(!row.delivery&&available){
     const at=occurrence(row,now);
     if(at!==null&&now<at+REMINDER_WINDOW_MS)active.set(row.id,{row,at,start:at,slot:-1});
    }
   }
   const state=row.delivery;
   if(state&&now>=state.start&&now<state.start+REMINDER_WINDOW_MS){
    const prior=prev&&prev.start===state.start&&sameSchedule(row,prev.row)?prev:undefined;
    active.set(row.id,{row,at:row.last,start:state.start,slot:Math.max(prior?.slot??-1,state.shownSlot),shownAt:prior?.shownAt??state.shownAt,attempt:prior?.attempt});
   }
   next.push(row);
  }
  const out:Due[]=[];
  if(available)for(const x of [...active.values()].sort((a,b)=>(a.slot<0?0:1)-(b.slot<0?0:1)||a.start-b.start)){
   if(out.length>=limit)break;
   const slot=Math.floor((now-x.start)/REMINDER_REPEAT_MS);
   const lastShown=x.shownAt??x.row.delivery?.shownAt;
   if(slot>x.slot&&!(typeof lastShown==="number"&&now-lastShown<REMINDER_REPEAT_MS)){
    // Reserve only a selected daily job. A queued sibling is not dismissed with it.
    if(x.row.daily&&!x.row.delivery){
     x.row={...x.row,last:x.at,lastDay:localDay(x.at),delivery:{start:x.at,shownSlot:-1}};
     next[next.findIndex(r=>r.id===x.row.id)]=x.row;
     dirty=true;
    }
    x.slot=slot;
    x.attempt={row:x.row,deadline:x.start+REMINDER_WINDOW_MS,slot};
    out.push(x.attempt);
   }
  }
  // Publish neither the dispatch nor its in-memory slot if storage fails.
  if(dirty)persist(next);
  this.active=active;
  return out;
 }
}
