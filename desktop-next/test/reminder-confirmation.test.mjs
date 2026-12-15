import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReminder,maySuggestReminder,wantsReminder} from '../src/reminder-chat.ts';
import {classifyReminder} from '../src/reminder-model.ts';
const at=+new Date(2026,11,13,12,0,0);
test('a separated date and clock survive intent words and explicit follow-ups',()=>{
 for(const [input,when] of [['明天提醒我晚上八点','2026-12-14T20:00'],['后天记得提醒我下午三点','2026-12-15T15:00'],['下周五提醒我下午六点','2026-12-18T18:00']]){
  const {draft,question}=parseReminder(input,at);
  assert.match(question,/做什么/);
  assert.equal(parseReminder('提醒我喝水',at+1000,draft).item.when,when);
  assert.equal(parseReminder(input+'喝水',at).item.when,when);
 }
 const {draft}=parseReminder('明天晚上提醒我喝水',at);
 assert.equal(parseReminder('八点',at,draft).item.when,'2026-12-14T20:00');
 assert.equal(parseReminder('帮我加个定时任务，十分钟后交作业',at).item.title,'交作业');
 const timed=parseReminder('十分钟后提醒我',at).draft;
 for(const t of ['不用提醒我了','算了','不设了','取消这条定时任务','不用了，谢谢','算了，谢谢你！'])assert.ok(parseReminder(t,at,timed).cancelled,t);
 assert.match(parseReminder('提醒我喝水',at+700000,timed).question,/已经过/);
 for(const text of ['明天或后天七点提醒我喝水','明天七点或八点提醒我喝水','明天十分钟后提醒我喝水','今天早上七点提醒我喝水','每周五提醒我晚上七点喝水'])assert.ok(parseReminder(text,at).question,text);
});
test('implicit suggestions require an actual positive model result, with local time only',async()=>{
 for(const text of ['今天天气怎样','我每天早上七点起床','请问定时任务怎么用','不用提醒我，明晚七点','明天七点打开 https://example.com','你好普拉娜','告诉我今天的新闻']){
  assert.equal(wantsReminder(text),false,text);
  assert.equal(maySuggestReminder(text),false,text);
 }
 const text='明天晚上八点交报告，别让我忘了';
 assert.equal(maySuggestReminder(text),true);assert.equal(parseReminder(text,at),null);
 assert.equal(parseReminder(text,at,undefined,true).item.when,'2026-12-14T20:00');
 const provider={model:'deepseek-test',promptMode:'system'},ctrl=new AbortController();
 for(const output of ['{"remind":true,"action":"open_url"}','{"remind":"true"}','{"remind":false}','{}','bad']){
  assert.equal(await classifyReminder(text,provider,async()=>output,ctrl.signal),false);
 }
 assert.equal(await classifyReminder(text,provider,async()=>{throw Error('offline');},ctrl.signal),false);
 assert.equal(await classifyReminder(text,provider,async()=>new Promise(r=>setTimeout(()=>r('{"remind":true}'),40)),ctrl.signal,5),false);
 assert.equal(await classifyReminder(text,provider,async p=>{assert.deepEqual(JSON.parse(p.messages.at(-1).content),{phase:'reminder_intent',text});return '{"remind":true}';},ctrl.signal),true);
});
