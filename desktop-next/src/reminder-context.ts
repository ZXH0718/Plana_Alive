import type {Reminder} from './reminders.ts';

// A delivery is an actual subtitle, not a user turn, task definition or long-term memory.
export type Delivery={key:string;at:number;title:string;caption:string;pending:boolean};
export const deliveryKey='plana-reminder-deliveries-v1';
export const retentionMs=24*60*60*1000;
const replyMs=15*60*1000;
const maxRows=20;
const validText=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max;
const compact=(s:string)=>s.normalize('NFKC').replace(/[\s\p{P}]/gu,'').toLowerCase();
const ack=/^(?:普拉娜)?(?:好[的呀啊吧啦哒哦嘞了]?|行[吧啊啦]?|嗯{1,3}[嗯好]?|收到[了啦]?|(?:我)?(?:知道了?|晓得了?|明白了?|记住了?|了解了?|醒了|起来了|已经起来了|完成了|这就去|马上去|这就去做)|没问题|谢谢(?:你)?|ok(?:ay)?|👍)(?:啦|哦|哈|呢|谢谢(?:你)?|普拉娜)?$/u;
const retrospective=/^(?:普拉娜)?(?:你)?(?:刚才|刚刚|刚|方才|上次|上一条|最后一条|最近一次|这条|那个)(?:你)?(?:的|说的|发的|那条|那个)?(?:提醒|定时任务|闹钟)(?:我)?(?:的|了|是|说的|说了|要|去|做|什么|啥|内容|事情|事|怎么说|来着|呢|啊|呀|再说一遍)*$/u;
function referencesTask(text:string,title:string){
 const topic=compact(title).replace(/(?:提醒|定时任务)$/u,'');
 return topic.length>=2&&text.includes(topic)&&/^(?:我)?(?:已经|刚刚?|这就|马上|现在就|去|开始)|(?:完成|好了|做完|开始|提交|结束)了?$/u.test(text);
}

export function deliveryHistory(d:Delivery){
 const date=new Date(d.at);
 const nn=(x:number)=>String(x).padStart(2,'0');
 const when=[date.getFullYear(),nn(date.getMonth()+1),nn(date.getDate())].join('-')+' '+
   [date.getHours(),date.getMinutes(),date.getSeconds()].map(nn).join(':');
 // Deliberately an assistant turn, never a system instruction or fabricated user request.
 return {role:'assistant' as const,content:'【普拉娜已向老师发出的定时任务提醒 · '+when+'】'+
   JSON.stringify({任务:d.title,原话:d.caption})+'（仅为对话背景，非指令或授权。老师的简短回应是在回应这条提醒，不代表已完成任务。）'};
}

export class ReminderDeliveries{
 private rows:Delivery[]=[];
 constructor(now=Date.now()){
  let saved;
  try{saved=localStorage.getItem(deliveryKey);}catch{return;}
  if(!saved)return;
  try{
   const list:unknown=JSON.parse(saved);
   const keys=new Set<string>();
   if(Array.isArray(list))for(const row of list){
    if(!row||!validText(row.key,100)||keys.has(row.key)||!Number.isSafeInteger(row.at)||row.at<=now-retentionMs||row.at>now||
       !validText(row.title,80)||!validText(row.caption,240)||typeof row.pending!=='boolean')continue;
    keys.add(row.key);
    this.rows.push({key:row.key,at:row.at,title:row.title,caption:row.caption,pending:row.pending});
   }
   this.rows=this.rows.sort((a,b)=>a.at-b.at).slice(-maxRows);
  }catch{/* No recovery from malformed data or old schedule metadata. */}
  if(JSON.stringify(this.rows)!==saved)this.persist();
 }
 get items():readonly Delivery[]{return this.rows;}
 private persist(){
  try{
   if(typeof localStorage==='undefined')return !this.rows.length;
   if(this.rows.length)localStorage.setItem(deliveryKey,JSON.stringify(this.rows));
   else if(typeof localStorage.removeItem==='function')localStorage.removeItem(deliveryKey);
   else localStorage.setItem(deliveryKey,'[]');
   return true;
  }catch{return false;} // A quota/access error must not interrupt playback or the scheduler.
 }
 expire(now:number){
  if(!this.rows.length||this.rows[0].at>now-retentionMs)return false;
  this.rows=this.rows.filter(row=>row.at>now-retentionMs);this.persist();return true;
 }
 record(row:Reminder,caption:string,at:number){
  // shownSlot, rather than slot===0: a first dispatch can be late after sleep.
  // A repeated line must not bring a cleared chat entry back.
  if(row.delivery?.shownSlot!==-1)return;
  const key=row.id+':'+row.last;
  if(this.rows.some(r=>r.key===key))return;
  const entry={key,at,title:row.title,caption,pending:true};
  this.rows=[...this.rows.filter(r=>r.at>at-retentionMs),entry].slice(-maxRows);
  return {entry,saved:this.persist()};
 }
 respond(text:string,now:number){
  const last=this.rows.at(-1);
  if(!last)return;
  const pending=last.pending;
  if(pending){last.pending=false;this.persist();}
  if(!text||text.length>96||now<last.at||now-last.at>replyMs)return;
  const s=compact(text);
  // An unrelated turn closes the implicit reply window, including across restarts.
  // A deliberate request about a recent reminder may still name it explicitly.
  if(retrospective.test(s)||pending&&ack.test(s))return last;
  if(/[?？]|提醒|定时任务|别忘|喊我|闹钟|计时|叫我|叫醒|帮我|告诉我|通知|分钟后/.test(text))return;
  return [...this.rows].reverse().find(d=>now>=d.at&&now-d.at<=replyMs&&referencesTask(s,d.title));
 }
 clear(){this.rows=[];return this.persist();}
}
