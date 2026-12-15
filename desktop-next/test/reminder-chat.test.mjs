import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReminder} from '../src/reminder-chat.ts';
import {ReminderRepeats,reminderAt,scheduledReminderAt,decodeReminders} from '../src/reminders.ts';
const now=+new Date(2026,11,11,20,15,10);
test('natural-language schedule captures content, exact time and recurrence',()=>{
 assert.equal(parseReminder('明晚九点半提醒我把书还了',now).item.when,'2026-12-12T21:30');
 assert.equal(parseReminder('普拉娜，明晚九点半提醒我把书还了',now).item.title,'书还了');
 assert.deepEqual(parseReminder('帮我设一个提醒，30秒后喝水',now).item,{when:'2026-12-11T20:15:40',title:'喝水',daily:false,dueAt:now+30000,kind:'auto',voice:true,custom:''});
 assert.equal(parseReminder('每天早上七点提醒我背单词',now).item.when,'2026-12-12T07:00');
 assert.equal(parseReminder('每天早上七点提醒我背单词',now).item.daily,true);
 assert.equal(parseReminder('下周一上午十点提醒我交报告',now).item.when,'2026-12-14T10:00');
 assert.equal(parseReminder('2026-12-12 19:05 提醒我交报告',now).item.when,'2026-12-12T19:05');
 assert.equal(parseReminder('提醒我半小时后复习',now).item.when,'2026-12-11T20:45:10');
 assert.match(parseReminder('今天下午3点提醒我喝水',now).question,/已经过/);
 assert.equal(parseReminder('不用提醒我，明早七点',now),null);
 assert.equal(parseReminder('我每天早上七点起床',now),null);
});
test('a missing time or task is requested and then linked to the next turn',()=>{
 let pending=parseReminder('帮我设定一个提醒，复习英语',now);
 assert.match(pending.question,/什么时候/);
 assert.equal(parseReminder('明晚九点',now,pending.draft).item.title,'复习英语');
 pending=parseReminder('十分钟后提醒我',now);
 assert.match(pending.question,/做什么/);
 assert.equal(parseReminder('交作业',now,pending.draft).item.when,'2026-12-11T20:25:10');
 assert.match(parseReminder('不用了',now,pending.draft).question,/没有创建/);
});
test('fires immediately and every thirty seconds, never at five minutes',()=>{
 const when='2026-12-11T20:15:40',at=reminderAt(when);
 let rows=[{id:'1',title:'喝水',kind:'auto',custom:'',when,daily:false,voice:true,last:0}];
 const store=next=>{rows=decodeReminders(JSON.stringify(next));};
 const queue=new ReminderRepeats(), fire=t=>{const due=queue.pulse(rows,t,true,store);queue.shown(due,rows,store);return due;};
 assert.deepEqual(fire(at-1),[]);
 assert.equal(fire(at)[0].slot,0);
 assert.deepEqual(fire(at+29999),[]);
 for(let i=1;i<=9;i++)assert.equal(fire(at+i*30000)[0].slot,i);
 assert.equal(rows.length,1);
 assert.deepEqual(fire(at+300000),[]);
 assert.deepEqual(rows,[]);
 assert.deepEqual(new ReminderRepeats().pulse(rows,at+300000,true,store),[]);
});
test('dismissal stops this occurrence without cancelling future or daily reminders',()=>{
 const when='2026-12-11T20:15',at=reminderAt(when);
 let rows=[{id:'1',title:'喝水',kind:'auto',custom:'',when,daily:true,voice:true,last:0},{id:'2',title:'睡觉',kind:'auto',custom:'',when:'2026-12-11T22:00',daily:false,voice:false,last:0}];
 const queue=new ReminderRepeats(), fire=(t,ready=true)=>queue.pulse(rows,t,ready,next=>{rows=next;});
 const due=fire(at);
 assert.equal(due[0].row.id,'1');
 queue.shown(due,rows,next=>{rows=next;},at);
 queue.dismiss();
 assert.deepEqual(fire(at+30000),[]);
 assert.equal(fire(reminderAt(rows[1].when))[0].row.id,'2');
 const tomorrow=reminderAt('2026-12-12T20:15');
 assert.deepEqual(fire(tomorrow,false),[]);
 assert.equal(fire(tomorrow+61000)[0].slot,2);
 assert.deepEqual(fire(tomorrow+62000),[]);
});


test('prunes expired consumed one-time reminders on restart without touching daily or future',()=>{
 const when='2026-12-11T20:15',at=reminderAt(when), base={title:'喝水',kind:'auto',custom:'',when,voice:true};
 let rows=[{...base,id:'done',daily:false,last:at},{...base,id:'daily',daily:true,last:at},{...base,id:'later',when:'2026-12-11T22:00',daily:false,last:0}];
 assert.deepEqual(new ReminderRepeats().pulse(rows,at+300000,true,next=>{rows=next;}),[]);
 assert.deepEqual(rows.map(x=>x.id),['daily','later']);
});

test('a stored relative reminder keeps its elapsed minutes across a local timezone change',()=>{
 const zone=process.env.TZ,initialZone=zone??Intl.DateTimeFormat().resolvedOptions().timeZone;
 try{
  process.env.TZ='Asia/Tokyo';
  const now=Date.UTC(2026,11,13,3,0);
  const {item}=parseReminder('十五分钟后提醒我起床',now);
  const daily=parseReminder('每天一点提醒我喝水',now).item;
  const originalDaily=scheduledReminderAt(daily);
  process.env.TZ='Asia/Shanghai';
  assert.equal(scheduledReminderAt(item),now+900000);
  assert.equal(scheduledReminderAt(daily)-originalDaily,3600000);
  const row={...item,id:'once',last:0};
  let rows=[row];const store=x=>{rows=decodeReminders(JSON.stringify(x));};
  const queue=new ReminderRepeats();
  assert.deepEqual(queue.pulse(rows,item.dueAt-1,true,store),[]);
  assert.equal(queue.pulse(rows,item.dueAt,true,store)[0].slot,0);
 }finally{process.env.TZ=initialZone;if(zone===undefined)delete process.env.TZ;}
});

test('overnight, busy or failed delivery is not auto-deleted until a real display',()=>{
 const when='2026-12-11T20:15',at=reminderAt(when);
 let rows=[{id:'once',title:'喝水',kind:'auto',custom:'',when,daily:false,voice:true,last:0}];
 const store=x=>{rows=decodeReminders(JSON.stringify(x));};
 const queue=new ReminderRepeats();
 assert.deepEqual(queue.pulse(rows,at,false,store),[]);
 const wake=at+8*3600000;
 assert.deepEqual(queue.pulse(rows,wake,false,store),[]);
 assert.equal(rows.length,1);
 const planned=queue.pulse(rows,wake,true,store);
 assert.equal(planned[0].deadline,wake+300000);
 // First attempt never displayed anything (e.g. TTS or display failed).
 const retryAt=wake+300001;
 const retry=queue.pulse(rows,retryAt,true,store);
 assert.equal(retry[0].deadline,retryAt+300000);
 queue.shown(retry,rows,store);
 assert.deepEqual(queue.pulse(rows,retryAt+300000,true,store),[]);
 assert.deepEqual(rows,[]);
});

test('restart resumes unfinished rounds without replaying an already displayed slot',()=>{
 const when='2026-12-11T20:15',at=reminderAt(when);
 let rows=[{id:'once',title:'喝水',kind:'auto',custom:'',when,daily:false,voice:true,last:0}];
 const store=x=>{rows=decodeReminders(JSON.stringify(x));};
 let queue=new ReminderRepeats();
 assert.equal(queue.pulse(rows,at,true,store)[0].slot,0);
 // First launch quit while composing. Retry the same slot after restart.
 queue=new ReminderRepeats();
 const due=queue.pulse(rows,at+1000,true,store);
 assert.equal(due[0].slot,0);
 queue.shown(due,rows,store);
 queue=new ReminderRepeats();
 assert.deepEqual(queue.pulse(rows,at+2000,true,store),[]);
 assert.equal(queue.pulse(rows,at+35000,true,store)[0].slot,1);
 queue.dismiss(rows,store);
 assert.deepEqual(new ReminderRepeats().pulse(rows,at+60000,true,store),[]);
 assert.deepEqual(rows,[]);
});

test('dispatching one reminder does not spend another reminder slot',()=>{
 const when='2026-12-11T20:15',at=reminderAt(when);
 let rows=['a','b'].map(id=>({id,title:'喝水',kind:'auto',custom:'',when,daily:false,voice:true,last:0}));
 const store=x=>{rows=decodeReminders(JSON.stringify(x));};
 const queue=new ReminderRepeats();
 const first=queue.pulse(rows,at,true,store,1);
 assert.deepEqual(first.map(d=>d.row.id),['a']);
 queue.shown(first,rows,store,at);
 queue.dismiss(rows,store);
 assert.deepEqual(rows.map(r=>r.id),['b']);
 assert.deepEqual(queue.pulse(rows,at+1000,true,store,1).map(d=>d.row.id),['b']);
});
test('combined relative duration and night-time midnight are parsed as stated',()=>{
 const noon=+new Date(2026,11,13,12);
 for(const phrase of ['一个半小时后','一小时三十分钟后','1 小时 30 分钟后','一小时半后','1.5小时后']){
  assert.equal(parseReminder(phrase+'提醒我复习',noon).item.dueAt,noon+90*60000);
 }
 assert.equal(parseReminder('0.5小时后提醒我复习',noon).item.dueAt,noon+1800000);
 assert.equal(parseReminder('三分钟二十秒后提醒我复习',noon).item.dueAt,noon+200000);
 assert.equal(parseReminder('再过1小时20分钟30秒叫我复习',noon).item.dueAt,noon+4830000);
 assert.match(parseReminder('晚上0点提醒我关灯',noon).question,/无效/);
 assert.equal(parseReminder('今天晚上十二点提醒我关灯',noon).item.when,'2026-12-14T00:00');
 assert.equal(parseReminder('明天凌晨零点半提醒我关灯',noon).item.when,'2026-12-14T00:30');
});

test('daily reminder does not fire twice on the same local day after a zone change',()=>{
 const zone=process.env.TZ,initialZone=zone??Intl.DateTimeFormat().resolvedOptions().timeZone;
 try{
  process.env.TZ='Asia/Tokyo';
  const when='2026-12-13T10:00';
  let rows=[{id:'daily',title:'喝水',kind:'auto',custom:'',when,daily:true,voice:true,last:0}];
  const store=x=>{rows=decodeReminders(JSON.stringify(x));};
  assert.equal(new ReminderRepeats().pulse(rows,reminderAt(when),true,store).length,1);
  process.env.TZ='Asia/Shanghai';
  const repeat=new ReminderRepeats();
  assert.deepEqual(repeat.pulse(rows,reminderAt(when),true,store),[]);
  assert.equal(repeat.pulse(rows,reminderAt('2026-12-14T10:00'),true,store).length,1);
 }finally{process.env.TZ=initialZone;if(zone===undefined)delete process.env.TZ;}
});
test('the next appearance is spaced 30 seconds from an actually delayed appearance',()=>{
 const when='2026-12-11T20:15',at=reminderAt(when);
 let rows=[{id:'once',title:'喝水',kind:'auto',custom:'',when,daily:false,voice:true,last:0}];
 const store=x=>{rows=decodeReminders(JSON.stringify(x));};
 const queue=new ReminderRepeats();
 const out=queue.pulse(rows,at+29000,true,store);
 queue.shown(out,rows,store,at+29000);
 const restarted=new ReminderRepeats();
 assert.deepEqual(restarted.pulse(rows,at+30000,true,store),[]);
 assert.deepEqual(restarted.pulse(rows,at+58999,true,store),[]);
 assert.equal(restarted.pulse(rows,at+59000,true,store)[0].slot,1);
});
test('a busy engine has not consumed today when the app restarts inside the window',()=>{
 const when='2026-12-11T20:15',at=reminderAt(when);
 let rows=[{id:'daily',title:'喝水',kind:'auto',custom:'',when,daily:true,voice:true,last:0}];
 const store=x=>{rows=decodeReminders(JSON.stringify(x));};
 assert.deepEqual(new ReminderRepeats().pulse(rows,at,false,store),[]);
 assert.equal(rows[0].last,0);
 assert.equal(new ReminderRepeats().pulse(rows,at+35000,true,store)[0].slot,1);
});
