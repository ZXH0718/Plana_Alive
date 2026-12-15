import {asLocalInput,type Reminder} from './reminders.ts';

type Draft={title?:string;when?:number;daily?:boolean;day?:string;period?:string;advanceMs?:number;zoneMinutes?:number};
export type ReminderIntent={draft:Draft;question?:string;cancelled?:true}|{item:Omit<Reminder,'id'|'last'>};
const digit=String.raw`[0-9零〇一二两三四五六七八九十百]`;
const num=digit+'+';
const date=String.raw`(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}月\d{1,2}[日号]|今天|今[早晚]|明天|明[早晚]|大后天|后天|(?:下个?|这个?|本)?(?:周|星期)[一二三四五六日天末])`;
const rel=new RegExp(`(?:再过|过|在)?\\s*(${num}(?:\\.\\d+)?|半)\\s*(?:个)?\\s*(小时|钟头|分鐘|分钟|秒钟|分|秒)(?:之?后|以后)`);
// A leading 过/再过 supplies the future direction even without a trailing 后.
const afterDelay=new RegExp(String.raw`(?:再过|过)\s*(${num}(?:\.\d+)?|半)\s*(?:个)?\s*(小时|钟头|分鐘|分钟|秒钟|分|秒)(?=\s*[,，、]?\s*(?:提醒|叫|喊|唤醒))`);
const delayEnd=String.raw`(?:之?后|以后|(?=\s*[,，、]?\s*(?:提醒|叫|喊|唤醒)))`;
const halfHourDelay=new RegExp(String.raw`(?:再过|过|在)?\s*(`+num+String.raw`)\s*(?:个)?\s*(?:半\s*(?:小时|钟头)|(?:小时|钟头)\s*半)\s*`+delayEnd);
const hours=String.raw`\s*(?:个)?\s*(?:小时|钟头)\s*`;
const minutes=String.raw`\s*(?:分鐘|分钟|分)\s*`;
const seconds=String.raw`\s*(?:秒钟|秒)\s*`;
const combinedDelay=new RegExp('(?:再过|过|在)?\\s*(?:('+num+'(?:\\.\\d+)?)'+hours+'(?:(?:('+num+')'+minutes+')(?:('+num+')'+seconds+')?|('+num+')'+seconds+')|('+num+')'+minutes+'('+num+')'+seconds+')'+delayEnd);
// A bare minute may not consume a count (or a prefix of it): 九点16人 ≠ 09:16.
const minuteEnd=String.raw`(?:\s*分(?:钟)?|(?!${digit}|\s*(?:个|人|位|名|组|队|场|节|件|条|次|班|本|号|份|页|张|瓶|公里|米|元)))`;
const abs=new RegExp(`(?:(${date})\\s*)?(早上|早晨|上午|中午|下午|傍晚|晚上|夜里|凌晨)?\\s*(${num})\\s*(?:[:：]\\s*(\\d{1,2})(?:[:：](\\d{1,2}))?(?![\\d:：])|[点时](?:(半|一刻|三刻)|\\s*(${num})${minuteEnd})?)`);
const dateToken=new RegExp(date);
const periodToken=/早上|早晨|上午|中午|下午|傍晚|晚上|夜里|凌晨/;
const readDate=(s:string)=>dateToken.exec(s)?.[0];
const readPeriod=(s:string)=>periodToken.exec(s)?.[0];
const request=/(?:提醒(?:下|一下)?我|(?:叫醒|喊醒|唤醒|叫|喊)(?:一下)?我|(?:帮我|给我)(?:定|设|设置)(?:个|一个)?(?:闹钟|计时器)|(?:设(?:置|定)?|定|添加|加|建(?:立)?|创建|安排)[个一条下]*(?:定时任务|(?:定时)?提醒|闹钟|计时器)|定时任务|给我(?:设|定)[个一条]*闹钟)/;
const schedule=/(?:每天|每日)\s*/;
const words='零一二三四五六七八九';
function number(s:string){
 if(s==='半')return .5;
 if(/^\d+(?:\.\d+)?$/.test(s))return Number(s);
 const normalized=s.replace(/两/g,'二').replace(/〇/g,'零');
 if(!/[十百]/.test(normalized))return Number([...normalized].map(c=>words.indexOf(c)).join(''));
 let total=0, digit=0;
 for(const c of normalized){
  if(c==='十'||c==='百'){total+=(digit||1)*(c==='十'?10:100);digit=0;}
  else {digit=words.indexOf(c);if(digit<0)return NaN;}
 }
 return total+digit;
}
// Share the duration grammar, but anchor advance notice to the event, never to "now".
function delay(s:string){
 const half=halfHourDelay.exec(s);
 if(half)return {range:half[0],ms:(number(half[1])*60+30)*60000};
 const combined=combinedDelay.exec(s);
 if(combined){
  const ms=(number(combined[1]??'0')*3600+number(combined[2]??combined[5]??'0')*60+number(combined[3]??combined[4]??combined[6]??'0'))*1000;
  return {range:combined[0],ms};
 }
 const m=rel.exec(s)??afterDelay.exec(s);
 if(!m)return null;
 const factor=['小时','钟头'].includes(m[2])?3600000:m[2]==='分鐘'||m[2].startsWith('分')?60000:1000;
 return {range:m[0],ms:number(m[1])*factor};
}
const clockHint=(s:string)=>abs.test(s)||!!delay(s);
const leadDuration=/^提前\s*([零〇一二两三四五六七八九十百\d.个半小时钟头分鐘分秒\s]+)/;
function advanceNotice(s:string){
 const start=s.indexOf('提前');
 if(start<0)return {text:s,ms:0};
 const before=s.slice(0,start),tail=s.slice(start);
 const match=leadDuration.exec(tail);
 const rest=tail.slice(match?.[0].length??2);
 // "九点提醒我提前出门" describes the task, not an offset to the alarm.
 if(!match&&request.test(before)&&!request.test(rest))return {text:s,ms:0};
 const duration=(match?.[1]??'').trim()+'后';
 const offset=delay(duration);
 // Do not silently take just the first value of an alternative or compound offset.
 if(!offset||offset.range!==duration||!(offset.ms>0&&offset.ms<=366*86400000)||
    /提前/.test(rest)||/^[\s,，、]*(?:或|还是|和|及|(?:至|到)(?=\s*[零〇一二两三四五六七八九十百\d半几])|[-~+]|以?后|之前|之后|[零〇一二两三四五六七八九十百\d半]+\s*(?:个?小时|分钟|秒))/.test(rest)){
  return {text:s,ms:0,error:'老师，提前多久还不明确。请直接告诉我希望收到提醒的具体时间。'};
 }
 // "九点提醒我提前十分钟出门" still has an explicit 09:00 alarm and a task.
 if(clockHint(before)&&/(?:提醒(?:一下|下)?|叫|喊)我\s*$/.test(before)&&
    !request.test(rest)&&/^[\p{L}]/u.test(rest))return {text:s,ms:0};
 return {text:before+' '+rest,ms:offset.ms};
}
// Strip the zone BEFORE clock matching so the 09:00 in UTC+09:00 is not an event.
// Only fixed offsets are representable by a one-shot dueAt; never guess a DST zone.
const knownZone=/(?:电脑)?本地时间|本机时间|电脑时间|(?:北京|中国|上海|东京|日本)(?:标准|当地)?(?:时间|时区)|Asia\/(?:Tokyo|Shanghai)(?![\w/])|(?<![a-z])(?:JST|(?:UTC|GMT)(?:\s*[+−-]\s*[\d.:]*)?)(?![a-z])(?:时间|时区)?/gi;
const otherZone=/时区|(?:当地|夏令|冬令|标准|美东|美西|格林威治|太平洋)时间|[东西][零一二两三四五六七八九十\d]+区|(?:Asia|America|Europe|Africa|Australia|Pacific|Atlantic|Indian|Etc)\/|(?<![a-z])(?:UTC|GMT|[ECMPAB][SD]T|JST|KST|IST|HKT|SGT|CEST|CET|BST|AEST|AEDT)(?![a-z])/i;
function extractZone(s:string):{text:string;minutes?:number;local?:boolean;error?:string}{
 const matches=s.match(knownZone)??[];
 const text=s.replace(knownZone,' ');
 const invalid={text,error:'老师，请只指定一个明确的时区，如北京时间、东京时间或 UTC+08:00，也可以直接告诉我电脑本地时间。'};
 // Catch unhandled named zones adjacent to a clock (“伦敦时间九点”, “九点纽约时间”)
 // without treating the task itself (“提醒我管理时间”) as a timezone.
 const label=text.replace(request,'#').replace(abs,'|').replace(dateToken,'').replace(periodToken,'')
  .replace(/(?:看看|查看|安排|管理|确认|检查|核对|调整|记录|计算|节省)时间/g,'');
 if(matches.length>1||otherZone.test(text)||/[\p{L}]{2,12}时间[\s,，]*[|#]|\|[\s,，]*[\p{L}]{2,12}时间/u.test(label))return invalid;
 const first=matches[0];
 if(!first)return {text};
 if(/^(?:电脑|本机|本地)/.test(first))return {text,local:true};
 const name=first.replace(/\s|时间|时区/g,'').replace('−','-');
 if(/^(?:东京|日本|Asia\/Tokyo|JST)/i.test(name))return {text,minutes:540};
 if(/^(?:北京|中国|上海|Asia\/Shanghai)/i.test(name))return {text,minutes:480};
 const match=/^(?:UTC|GMT)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/i.exec(name);
 if(!match)return invalid;
 const h=Number(match[2]??0),m=Number(match[3]??0);
 if(h>14||m>59||(h===14&&m!==0))return invalid;
 return {text,minutes:(match[1]==='-'?-1:1)*(h*60+m)};
}
type ReadTime={range:string;at:number;error?:string};
function timeOf(s:string,now:number,daily:boolean,zoneMinutes?:number):ReadTime|null{
 const badTime=(range:string,error:string)=>({range,at:NaN,error});
 const ambiguous='老师，请一次告诉我一个明确的提醒时间。';
 if(/(?:每\s*(?:隔\s*)?[零〇一二两三四五六七八九十百\d几]+\s*(?:个\s*)?(?:天|日|周|星期|月|年|小时|分钟|秒)|隔天|隔日)/.test(s))
  return badTime('','目前只支持一次性或每天提醒。请告诉我具体日期和时间，或每天几点提醒。');
 if(/(?:每(?:个?周|星期|月|年|隔|小时|分钟|晚|早)|工作日|下下(?:周|星期)|昨天|前天|昨晚|昨早|下个?月|明年|[一二两三四五六七八九十\d]+天后)/.test(s))return badTime('','老师，请说一个具体日期和时间，或者每天的固定时间。');
 const relative=delay(s);
 if(zoneMinutes!==undefined){
  // Daily rows recur on the computer's clock; converting a foreign zone just once
  // would silently drift when the local DST offset changes.
  if(daily)return badTime('','每天重复按电脑本地时间执行。老师，请改用本地时间，或设置一次性任务。');
  if(relative)return badTime('',ambiguous);
 }
 if(relative){
  const rest=s.replace(relative.range,'');
  if(dateToken.test(rest)||abs.test(rest)||delay(rest))return badTime(relative.range,ambiguous);
  if(daily||!relative.ms||relative.ms>366*86400000)return badTime(relative.range,'请给我一个有效的未来时间；每天重复请直接给具体几点。');
  return {range:relative.range,at:Math.ceil((now+relative.ms)/1000)*1000};
 }
 const a=abs.exec(s);
 if(!a)return null;
 // Date and daypart may be separated from the clock by the user's request.
 const [raw,attachedDay,attachedPeriod,hour='',colon,secondsText,quarter,minute]=a;
 const rest=s.replace(raw,'');
 const day=attachedDay||readDate(rest)||'',period=attachedPeriod||readPeriod(rest)||'';
 if(abs.test(rest)||[...s.matchAll(new RegExp(date,'g'))].length>1||
    [...s.matchAll(new RegExp(periodToken,'g'))].length>1||/(?:或(?:者)?|还是|到|至|[-~])\s*[零〇一二两三四五六七八九十\d]+\s*[点时]/.test(s.replace(raw,'')))return badTime(raw,ambiguous);
 let h=number(hour);
 const sec=Number(secondsText??0);
 const min=colon?+colon:quarter?({半:30,一刻:15,三刻:45}[quarter]??0):minute?number(minute):0;
 const p=period||(day.endsWith('晚')?'晚上':day.endsWith('早')?'早上':'');
 const bad=(error:string)=>({range:raw,at:NaN,error});
 if((day.endsWith('早')&&period&&!/上午|早晨|早上/.test(period))||(day.endsWith('晚')&&period&&!/晚上|夜里|傍晚/.test(period))||
    (/早上|早晨|上午|凌晨/.test(p)&&h>12)||(/下午|傍晚|晚上|夜里/.test(p)&&h===0))return bad('这个时间无效，老师能再说一下具体几点吗？');
 if(!Number.isInteger(h)||!Number.isInteger(min)||sec>59||min>59||h>23||h<0||(h===0&&p!==""&&p!=="凌晨"))return bad('这个时间无效，老师能再说一下具体几点吗？');
 const midnightCarry=h===12&&/晚上|夜里/.test(p);
 if((p==='凌晨'&&h===12)||midnightCarry)h=0;
 else if(/下午|傍晚|晚上|夜里/.test(p)&&h<12)h+=12;
 else if(p==='中午'&&h<=2)h+=12;
 // Do calendar arithmetic on the requested wall date, not the host's date.
 // UTC setters prevent the host's daylight-saving rules from altering a foreign clock.
 const d=new Date(now+(zoneMinutes??-new Date(now).getTimezoneOffset())*60000);
 if(day.includes('-')||day.includes('/')){
  const [y,m,dd]=day.split(/[-/]/).map(Number);d.setUTCFullYear(y,m-1,dd);
  if(d.getUTCMonth()!==m-1||d.getUTCDate()!==dd)return bad('这个日期不存在，老师能再确认一下吗？');
 }else if(day.includes('月')){
  const [_,m,dd]=/(\d+)月(\d+)/.exec(day)!;d.setUTCMonth(+m-1,+dd);
  if(d.getUTCMonth()!==+m-1||d.getUTCDate()!==+dd)return bad('这个日期不存在，老师能再确认一下吗？');
 }else if(day.startsWith('明'))d.setUTCDate(d.getUTCDate()+1);
 else if(day==='后天'||day==='大后天')d.setUTCDate(d.getUTCDate()+(day==='后天'?2:3));
 else if(/周|星期/.test(day)){
  if(day.endsWith('末'))return bad('周末是周六还是周日？老师告诉我具体哪一天吧。');
  const target='日一二三四五六'.indexOf(day.slice(-1).replace('天','日'));
  const mondayIndex=(d.getUTCDay()+6)%7;
  const targetIndex=(target+6)%7;
  if(day.startsWith('下'))d.setUTCDate(d.getUTCDate()+7-mondayIndex+targetIndex);
  else if(/^[这本]/.test(day))d.setUTCDate(d.getUTCDate()-mondayIndex+targetIndex);
  else d.setUTCDate(d.getUTCDate()+(target-d.getUTCDay()+7)%7);
 }
 if(midnightCarry)d.setUTCDate(d.getUTCDate()+1);
 d.setUTCHours(h,min,sec,0);
 const instant=()=>{
  if(zoneMinutes!==undefined)return +d-zoneMinutes*60000;
  const local=new Date(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),h,min,sec);
  return local.getHours()===h&&local.getMinutes()===min&&local.getDate()===d.getUTCDate()?+local:NaN;
 };
 let at=instant();
 if(at<=now){
  if(!day)d.setUTCDate(d.getUTCDate()+1);
  else if(/^(?:周|星期)/.test(day))d.setUTCDate(d.getUTCDate()+7);
  else return bad('这个时间已经过了，老师想改到什么时候？');
  at=instant();
 }
 if(!Number.isFinite(at))return bad('这个本地时间不存在，请重新选择时间。');
 return {range:raw,at};
}
const tidy=(t:string)=>t.replace(/^[\s，,：:。；;？！!?、]+|[\s，,：:。；;？！!?、]+$/g,'').trim();
const normalize=(text:string)=>text.normalize('NFKC').trim()
 .replace(/(?:不要|别)忘(?:了|记)(?=.{0,10}(?:提醒|叫我|叫醒|喊我|定时任务|闹钟))/gu,'记得');
function nonRequest(s:string){
 // These are questions about an existing reminder, not permission to create another.
 // Reject them before classification and also when a previous turn left a draft.
 if(/提醒|(?:叫醒?|喊醒?|唤醒)我|定时任务|闹钟|计时器/.test(s)){
  if(/(?:设(?:置|定)?|创?建|添加|保存|安排|生效)(?:好|上|完|成功|过)?了?(?:吗|么|没(?:有)?)[?!.。]*$/.test(s))return true;
  if(/(?:刚刚?|刚才|之前|上次|已经|昨天|昨晚|以前|先前).{0,48}(?:提醒|叫|喊|唤醒|闹钟|定时任务)/.test(s)&&
     /(?:[了过吗么]|没(?:有)?|来着|什么|哪个|几点)[?!.。]*$/.test(s))return true;
  const quote=/[“「『"‘'](.*?)[”」』"’']/.exec(s);
  if(quote&&request.test(quote[1])&&/(?:翻译|译成|改写|举例|解释这句话)/.test(s))return true;
 }
 // “叫我” also means “address me as”. Exclude these turns even in a draft or model fallback.
 if(/(?:为什么|为啥|为何|干嘛|凭什么)[^，,。!?！？]{0,16}(?:叫|喊|提醒|唤)(?:醒|一下)?我/.test(s))return true;
 const bareCall=/(?:叫|喊)(?:一下)?我/;
 if(bareCall.test(s)&&!request.test(s.replace(bareCall,''))){
  if(/(?:叫|喊)我(?:什么|啥|老师|先生|同学|主人|哥哥|姐姐)(?:呀|呢|吗|啊|吧|了)?[!！?？。]*$/.test(s))return true;
  if(!clockHint(s)&&!dateToken.test(s)&&!periodToken.test(s)&&
     !/(?:到时|到点|等会|一会|稍后|过会|提前|(?:叫|喊)(?:一下)?我(?:起床|起来|去|睡|吃|喝|休息|交|参加|上课|开会|学习|复习))/.test(s))return true;
 }
 return /(?:不要|不用|不必|无需|不想|不需要|别|取消|删掉|删除|如何|怎么|示例|例子|比如|演示|假如|假设|查询|查看|有哪些|几个|有几个).{0,14}(?:设|定时|提醒|叫我|叫醒|喊我|闹钟|计时器)|^(?:如果|假如)|(?:定时任务|闹钟|提醒).{0,12}(?:是什么|怎么|如何|有哪些|在哪里|在哪|取消|删除|设置界面|功能|原理)/.test(s);
}
export function wantsReminder(text:string){
 const s=normalize(text);
 const match=request.exec(s);
 if(!match||nonRequest(s)||match[0]==='定时任务')return false;
 const before=s.slice(0,match.index).trim();
 // Keywords can be reported speech or a question about a habit/capability.
 // Leave uncertain turns to the intent model, not to the clock parser.
 if(/[“「『"‘']|(?:说|提到|总是|经常|通常|都会|会不会|是否|好像|也许|可能|你觉得|我在想|有人|刚才|之前|上次|昨天|以前)|^(?:[他她它]|同学|室友|我[爸妈])/.test(before))return false;
 const polite=/(?:请|麻烦|拜托|记得|帮我|给我|能不能|能否|可不可以|可以|你能|您能|^能)/.test(before+match[0])||
  /(?:可以吗|行吗|好吗|好不好)[?!.。]*$/.test(s);
 if(/[吗嘛呢么?][?!.。]*$/.test(s))return polite&&
  (clockHint(s)||dateToken.test(s)||periodToken.test(s)||schedule.test(s)||/(?:请|麻烦|帮我|给我)/.test(s));
 // Some durations end immediately at the imperative ("过半个钟头喊醒我").
 return polite||!before||clockHint(before+match[0])||dateToken.test(before)||periodToken.test(before)||schedule.test(before)||
   /(?:^普拉娜[，,]?|到时(?:候)?|到点|过会|等会|稍后|提前.*|我想|我要|我需要)$/.test(before);
}
// A bounded, topic-specific prefilter, NOT an authorization. Only the user's
// own short chat turn may be classified. No desktop data, tools or history.
export function maySuggestReminder(text:string){
 const s=normalize(text);
 if(!s||s.length>500||wantsReminder(s)||nonRequest(s)||/https?:\/\/|www\.|[<>{}\u0000-\u001f]|(?:不要|不用|不必|无需|取消|删除|算了)|(?:天气|气温|下雨|几点了|平时|习惯|通常|一般|例如|例句|举例|翻译|代码|脚本)/i.test(s))return false;
 if(request.test(s))return true;
 const direct=/(?:别让我忘|怕(?:我|自己)?忘|别让.{0,6}错过|别让.{0,6}睡过|到(?:时候|点|时).{0,12}(?:叫|喊|催|通知|告诉|说|提|敲|叮)|催(?:我|一下)|提(?:醒|我|个醒)|闹铃|闹钟|计时)/.test(s);
 const cue=/(?:别忘|记得|喊|叫醒|叫(?:一下|一声)|跟我说|告诉我|通知(?:我|一下)|敲(?:我|一下)|叮(?:我|一下)|帮我记)/.test(s);
 const clock=clockHint(s);
 return direct||cue&&(clock||dateToken.test(s)&&!/^告诉我/.test(s)||periodToken.test(s)||/过会|等会|一会|稍后/.test(s))||
   clock&&!schedule.test(s)&&!/[?？]$/.test(s)&&s.length<=240;
}
const cancel=/^(?:(?:这(?:个|条))?(?:定时任务|提醒|闹钟)?(?:还是)?(?:先)?(?:算了|不用|不要|不需要|没事|别|不|取消|撤销)(?:再)?(?:帮我|给我)?(?:设置|设定|设|创建|添加|建|定)?(?:这个|这条)?(?:定时任务|提醒我?|闹钟)?(?:了|吧|啦|了吧)?)[。！!，, ]*$/;
export function parseReminder(text:string,now=Date.now(),pending?:Draft,modelIntent=false):ReminderIntent|null{
 const s=normalize(text);
 const answer=s.replace(/^(?:普拉娜|谢谢(?:你)?)[\s,，。！!、]*/,'')
  .replace(/[\s,，。！!、]*(?:谢谢(?:你)?|多谢|辛苦了|普拉娜)(?:啦|了|哈)?[\s,，。！!、]*$/,'');
 if(pending&&cancel.test(answer))return {draft:{},cancelled:true,question:'好的，这条提醒没有创建。'};
 const fresh=wantsReminder(s)||(modelIntent&&maySuggestReminder(s));
 // A draft may consume a plain answer ("八点", "喝水"), not a new ambiguous request.
 if(!fresh&&(!pending||request.test(s))||nonRequest(s))return null;
 // A reply may itself contain “提醒我”, e.g. “十分钟后提醒我” → “提醒我喝水”.
 // Reuse only missing fields; a new explicit time starts a separate request.
 const zone=extractZone(s);
 if(zone.error)return {draft:{},question:zone.error};
 const advance=advanceNotice(zone.text);
 const follow=!!pending&&(!fresh||!clockHint(advance.text));
 const daily=!!(schedule.test(s)||follow&&pending?.daily);
 const day=readDate(s)??(follow?pending?.day:undefined);
 const period=readPeriod(s)??(follow?pending?.period:undefined);
 const previousDay=day&&!readDate(s)?day:'',previousPeriod=period&&!readPeriod(s)?period:'';
 const timedText=previousDay+previousPeriod+advance.text;
 const zoneMinutes=zone.minutes??(follow&&!zone.local?pending?.zoneMinutes:undefined);
 const t=timeOf(timedText,now,daily,zoneMinutes);
 if(!fresh&&pending?.title&&!t&&!day&&!period)return null;
 if(!fresh&&!t&&/[?？]/.test(s))return null;
 const title=tidy((t?timedText.replace(t.range,''):advance.text)
  .replace(dateToken,'').replace(periodToken,'').replace(request,'').replace(schedule,'')
  .replace(/^(?:(?:普拉娜|请|能不能|可以|麻烦你|帮我|给我|记得|一下|到|在|把|去|帮忙)[，,：: ]*)+/,'')
  .replace(/(?:一下|一声|可以吗|好吗|行吗|的时候|时|吧|呀|哈|一下吧|谢谢)[。！？!?，, ]*$/,''));
 const draft:Draft={title:title||(/叫醒我|喊醒我|唤醒我/.test(s)?'起床':undefined)||(follow?pending?.title:undefined),
  when:t?t.error?undefined:t.at:follow&&!zone.local&&zone.minutes===undefined&&!readDate(s)&&!readPeriod(s)?pending?.when:undefined,daily,
  ...(!t&&zoneMinutes!==undefined?{zoneMinutes}:{}),
  ...(!t&&day?{day}:{}),...(!t&&period?{period}:{})};
 if(advance.error)return {draft:{...draft,when:undefined},question:advance.error};
 if(t?.error)return {draft,question:t.error};
 const lead=advance.ms||(follow?pending?.advanceMs:undefined);
 if(lead){
  if(!draft.when)return {draft:{...draft,advanceMs:lead},question:'老师，事情是几点开始？我会按您说的时间提前提醒。'};
  draft.when-=lead;
  if(daily&&!day&&draft.when<=now){
   const next=new Date(draft.when);next.setDate(next.getDate()+1);draft.when=+next;
  }
 }
 if(draft.when!==undefined&&draft.when<=now)return {draft:{...draft,when:undefined},question:'这个时间已经过了，老师想改到什么时候？'};
 if(!draft.when)return {draft,question:'老师，想什么时候提醒？比如「明晚九点半」或「20 分钟后」。'};
 if(!draft.title)return {draft,question:'老师，到时候要提醒你做什么？'};
 // This is only a timing/content hint; the model will distill even a long utterance into a short title.
 return {item:{title:draft.title,when:asLocalInput(new Date(draft.when),true),daily,...(daily?{}:{dueAt:draft.when}),kind:'auto',voice:true,custom:''}};
}
