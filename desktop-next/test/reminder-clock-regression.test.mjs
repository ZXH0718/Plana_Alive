import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReminder} from '../src/reminder-chat.ts';

function inZone(name,run){
 const before=process.env.TZ;
 try{process.env.TZ=name;run();}
 finally{if(before===undefined)delete process.env.TZ;else process.env.TZ=before;}
}

test('an attendance count is part of the event, not a bare minute',()=>inZone('Asia/Shanghai',()=>{
 const now=+new Date(2026,11,15,7);
 assert.equal(parseReminder('九点 10 个人开会，提醒我参加',now).item.when,'2026-12-15T09:00');
 assert.equal(parseReminder('九点16人视频会议',now,undefined,true).item.when,'2026-12-15T09:00');
 for(const count of ['10 个人','16人','十六人','12位','二十名']){
  const {item}=parseReminder('九点'+(count==='10 个人'?' ':'')+count+'视频会议，提醒我参加',now);
  assert.equal(item?.when,'2026-12-15T09:00',count);
  assert.ok(item.title.includes(count),item.title);
 }
 for(const [clock,expected] of [['九点十分','09:10'],['九点十五','09:15'],['09:10','09:10'],['9点 10 分','09:10'],['九点15','09:15']]){
  assert.equal(parseReminder(clock+'提醒我开会',now).item?.when,'2026-12-15T'+expected,clock);
 }
}));

test('fixed-zone clocks become real instants and display in computer local time',()=>inZone('Asia/Shanghai',()=>{
 const now=+new Date(2026,11,15,15,30);
 for(const [zone,hour] of [
  ['东京时间','08:00'],['日本标准时间','08:00'],['JST','08:00'],['Asia/Tokyo','08:00'],
  ['北京时间','09:00'],['中国时间','09:00'],['本地时间','09:00'],['Asia/Shanghai','09:00'],
  ['UTC','17:00'],['UTC+9','08:00'],['UTC+09:00','08:00'],['UTC+0530','11:30'],['UTC−04:00','21:00'],['GMT-5','22:00'],
 ]){
  const {item}=parseReminder('明天'+zone+'上午九点提醒我开会',now);
  assert.equal(item?.when,'2026-12-16T'+hour,zone);
  assert.equal(item.dueAt,+new Date(item.when));
  assert.equal(item.title,'开会');
 }
 assert.equal(parseReminder('明天东京时间九点开会，提前十分钟提醒我',now).item.when,'2026-12-16T07:50');
 const draft=parseReminder('明天日本时间提醒我交作业',now).draft;
 assert.equal(parseReminder('上午九点',now,draft).item.when,'2026-12-16T08:00');
 assert.equal(parseReminder('本地时间上午九点',now,draft).item.when,'2026-12-16T09:00');
}));

test('today and tomorrow follow the named zone, including the day and year boundary',()=>inZone('Asia/Shanghai',()=>{
 // Beijing Dec 31 23:30, Tokyo Jan 1 00:30.
 const now=+new Date(2026,11,31,23,30);
 assert.equal(parseReminder('今天东京时间凌晨零点四十五分提醒我开会',now).item.when,'2026-12-31T23:45');
 assert.equal(parseReminder('明天东京时间上午九点提醒我开会',now).item.when,'2027-01-02T08:00');
 assert.equal(parseReminder('明天东京时间凌晨零点五分提醒我开会',now).item.when,'2027-01-01T23:05');
 assert.equal(parseReminder('明天UTC+09:00 09:00提醒我开会',now).item.when,'2027-01-02T08:00');
 assert.equal(parseReminder('明天UTC-08:00 23:00提醒我开会',now).item.when,'2027-01-02T15:00');
}));

test('unknown, conflicting, incomplete and invalid zone clocks never become an accidental local alarm',()=>inZone('Asia/Shanghai',()=>{
 const now=+new Date(2026,11,15,7);
 for(const zone of ['伦敦时间','纽约时间','America/New_York','美东时间','CST','北京时间东京时间','东京时间 UTC-05:00','UTC+14:30','UTC+09:80','UTC+25','UTC+','UTC+9.5']){
  const result=parseReminder('明天'+zone+'上午九点提醒我开会',now);
  assert.ok(result?.question,zone);
  assert.equal(result.draft.when,undefined,zone);
 }
 assert.equal(parseReminder('UTC+09:00 提醒我开会',now).draft.when,undefined);
 assert.equal(parseReminder('明天纽约时间提醒我上午九点开会',now).draft.when,undefined);
 assert.equal(parseReminder('每天东京时间九点提醒我开会',now).draft.when,undefined);
 assert.equal(parseReminder('九点提醒我管理时间',now).item.when,'2026-12-15T09:00');
}));

test('a nonexistent host-local DST hour does not invalidate the same clock in Japan',()=>inZone('America/New_York',()=>{
 const now=Date.parse('2026-03-07T12:00:00-05:00');
 assert.match(parseReminder('明天凌晨二点半提醒我开会',now).question,/不存在/);
 const {item}=parseReminder('2026-03-08 东京时间凌晨二点半提醒我开会',now);
 assert.equal(item.dueAt,Date.parse('2026-03-08T02:30:00+09:00'));
 assert.equal(item.when,'2026-03-07T12:30');
}));

test('next weekday with 个 uses next calendar week even across New Year',()=>{
 for(const [now,expected] of [['2026-12-16T10:00','2026-12-25'],['2026-12-30T10:00','2027-01-08']]){
  for(const day of ['下个星期五','下星期五','下周五']){
   const {item}=parseReminder(day+'早上八点提醒我开会',+new Date(now));
   assert.equal(item.when,expected+'T08:00');
   assert.equal(item.title,'开会');
  }
 }
});

test('clock seconds are preserved in local and fixed-zone schedules',()=>inZone('Asia/Shanghai',()=>{
 const now=+new Date(2026,11,16,10);
 const {item}=parseReminder('明天8:30:45提醒我开会',now);
 assert.equal(item.title,'开会');
 assert.equal(item.when,'2026-12-17T08:30:45');
 assert.equal(item.dueAt,+new Date(2026,11,17,8,30,45));
 assert.equal(parseReminder('东京时间明天8:30:45提醒我开会',now).item.when,'2026-12-17T07:30:45');
 assert.equal(parseReminder('每天8:30:45提醒我开会',now).item.when,'2026-12-17T08:30:45');
 assert.ok(parseReminder('明天8:30:60提醒我开会',now).question);
}));

test('unsupported intervals ask for clarification instead of creating a one-off',()=>{
 const now=+new Date(2026,11,16,10);
 for(const repeat of ['每两天一次','每 2 天一次','隔天','每隔三天','每两个星期']){
  const result=parseReminder('明天九点提醒我去开会，'+repeat,now);
  assert.equal(result.item,undefined);
  assert.match(result.question,/一次性或每天/);
 }
});
