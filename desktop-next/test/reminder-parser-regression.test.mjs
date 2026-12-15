import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReminder,wantsReminder,maySuggestReminder} from '../src/reminder-chat.ts';

const now=+new Date(2026,11,15,7,0);

test('提前 subtracts one lead time from the event, including a previous calendar day',()=>{
 for(const [text,when] of [
  ['明天上午九点开会，提前十分钟提醒我','2026-12-16T08:50'],
  ['九点开会，提醒我提前十分钟','2026-12-15T08:50'],
  ['明天凌晨零点五分开会，提前 10 分钟提醒我','2026-12-15T23:55'],
  ['提前半小时提醒我明天上午九点开会','2026-12-16T08:30'],
  ['明天上午九点开会，提前一个半小时提醒我','2026-12-16T07:30'],
  ['明天上午九点开会，提前一小时二十分钟提醒我','2026-12-16T07:40'],
  ['一小时后开会，提前十分钟提醒我','2026-12-15T07:50'],
 ]){
  const {item}=parseReminder(text,now);
  assert.equal(item?.when,when,text);
  assert.equal(item.dueAt,+new Date(when));
  assert.equal(item.title,'开会');
 }
 for(const task of ['提前出门','提前十分钟出门','提前十分钟到教室']){
  const {item}=parseReminder('明天上午九点提醒我'+task,now);
  assert.equal(item.when,'2026-12-16T09:00');
  assert.equal(item.title,task);
 }
});

test('missing event time prompts for a follow-up; past and ambiguous offsets do not create tasks',()=>{
 const pending=parseReminder('提前十分钟提醒我开会',now);
 assert.match(pending.question,/几点/);
 assert.equal(parseReminder('明天上午九点',now,pending.draft).item.when,'2026-12-16T08:50');
 const late=+new Date(2026,11,15,8,55);
 assert.match(parseReminder('今天上午九点开会，提前十分钟提醒我',late).question,/已经过/);
 assert.equal(parseReminder('每天上午九点开会，提前十分钟提醒我',late).item.when,'2026-12-16T08:50');
 for(const lead of ['提前几分钟','提前零分钟','提前十分钟或二十分钟','提前十分钟、提前五分钟','提前十到十五分钟','提前十分钟到半小时']){
  const parsed=parseReminder('明天上午九点开会，'+lead+'提醒我',now);
  assert.ok(parsed?.question,lead);
  assert.equal(parsed.draft.when,undefined,lead);
 }
});

test('ordinary forms of address do not create or continue a reminder or trigger the implicit classifier',()=>{
 const pending=parseReminder('十分钟后提醒我',now).draft;
 for(const text of ['你为什么叫我老师？','你为啥一直叫我老师','你叫我什么？','以后叫我小李吧','可以叫我老师吗？']){
  assert.equal(wantsReminder(text),false,text);
  assert.equal(maySuggestReminder(text),false,text);
  assert.equal(parseReminder(text,now),null,text);
  assert.equal(parseReminder(text,now,pending,true),null,text);
 }
 assert.equal(parseReminder('你能明早七点叫我起床吗？',now).item.when,'2026-12-16T07:00');
 assert.equal(parseReminder('三十分钟后叫我起来',now).item.when,'2026-12-15T07:30');
 assert.match(parseReminder('请叫醒我',now).question,/什么时候/);
 assert.match(parseReminder('提醒我去叫我老师',now).question,/什么时候/);
 const implicit='明早九点开会，提前十分钟敲我一下';
 assert.equal(maySuggestReminder(implicit),true);
 assert.equal(parseReminder(implicit,now),null);
 assert.equal(parseReminder(implicit,now,undefined,true).item.when,'2026-12-16T08:50');
});
