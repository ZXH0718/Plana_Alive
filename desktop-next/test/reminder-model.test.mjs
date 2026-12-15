import test from 'node:test';
import assert from 'node:assert/strict';
import {generateReminder} from '../src/reminder-model.ts';
import {parseReminder} from '../src/reminder-chat.ts';
import {decodeReminders,reminderReceipt} from '../src/reminders.ts';
const now=new Date(2026,11,11,23,40).getTime(), nap='午休开始了，三十分之后叫醒我';
const provider={model:'deepseek-test',promptMode:'system'}, persona='【角色扮演】沉静、认真，称对方为老师。【原著台词的风格锚点】旧协议';
const input={phase:'plan',utterances:[nap],localWhen:'2026-12-12T00:10',now:'2026-12-11T23:40',daily:false};
const confirmation={reply:'老师，安心休息吧。半小时后我来叫您。',speech:'先生、ゆっくりお休みください。三十分後にお声がけします。'};
const fallback={reply:'老师，小睡的时间到了。该起身了。',speech:'先生、そろそろ起きる時間です。'};
const plan={title:'小睡唤醒',action:'小睡三十分钟后叫老师起床',confirmation,fallback};
test('user wording is sent only at creation; protocol uses actual selected model and existing role; echo rejected',async()=>{
 for(const promptMode of ['system','task']){
  const sent=[];let n=0;
  const result=await generateReminder(input,{...provider,promptMode},persona,async p=>{sent.push(p);return JSON.stringify(++n===1?{...plan,title:nap}:plan);},new AbortController().signal);
  assert.equal(n,2);assert.equal(result.title,'小睡唤醒');assert.deepEqual(result.meaning,{v:1,action:plan.action,fallback});assert.deepEqual(result.confirmation,confirmation);
  assert.deepEqual(sent[0].thinking,{type:'disabled'});assert.equal(sent[0].model,provider.model);
  assert.ok(JSON.stringify(sent[0]).includes(nap));assert.ok(JSON.stringify(sent[0]).includes('沉静、认真'));assert.ok(!JSON.stringify(sent[0]).includes('旧协议'));
  const due=[];const result2=await generateReminder({phase:'due',title:result.title,action:result.meaning.action,localWhen:input.localWhen},provider,persona,async p=>{due.push(p);return JSON.stringify({lines:[fallback,{reply:'老师，醒一醒。',speech:'先生、起きてください。'}]});},new AbortController().signal);
  assert.equal(result2.length,2);assert.deepEqual(result2[0],fallback);
  const wire=JSON.stringify(due);assert.ok(wire.includes(plan.action));assert.ok(!wire.includes(nap));assert.ok(!wire.includes(confirmation.reply));assert.ok(!wire.includes('desktopContext'));
 }
});
test('unsupported model output is not silently turned into a fake successful schedule',async()=>{
 await assert.rejects(generateReminder(input,provider,persona,async()=>JSON.stringify({...plan,confirmation:{reply:'ok'},fallback}),new AbortController().signal));
 const ctrl=new AbortController();ctrl.abort();let calls=0;
 await assert.rejects(generateReminder(input,provider,persona,async()=>{calls++;return JSON.stringify(plan);},ctrl.signal),/abort/i);assert.equal(calls,0);
});
test('clock anchors both relative times and wake-up even without a redundant action object',()=>{
 assert.equal(parseReminder(nap,now).item.when,'2026-12-12T00:10');
 assert.equal(parseReminder('准备读书了，两个小时之后提醒我休息',now).item.when,'2026-12-12T01:40');
 assert.equal(parseReminder('过半个钟头喊醒我',now).item.when,'2026-12-12T00:10');
});
test('legacy rows survive; only known bounded model metadata can trigger due requests',()=>{
 const row={id:'one',title:'喝水',kind:'auto',custom:'',when:'2026-12-12T09:00',daily:false,voice:true,last:0};
 assert.deepEqual(decodeReminders(JSON.stringify([row])),[row]);
 assert.deepEqual(decodeReminders(JSON.stringify([{...row,meaning:{v:9,action:'未知版本'}}])),[row]);
 assert.deepEqual(decodeReminders(JSON.stringify([{...row,meaning:{v:1,action:plan.action,fallback}}]))[0].meaning,{v:1,action:plan.action,fallback});
});

test('the program prints its stored local time and model clock readings are excluded',async()=>{
 const sent=+new Date(2026,11,12,22,17,0);
 const {item}=parseReminder('准备午休，十五分钟之后叫醒我',sent);
 assert.equal(reminderReceipt(item.when,item.daily),'已设好 · 2026-12-12 22:32');
 assert.equal(reminderReceipt(item.when,true),'已设好 · 每天 22:32');
 const mistaken={reply:'老师，现在14:32，请起来吧。',speech:'先生、今は十四時三十二分です。'};
 const received=await generateReminder(input,provider,persona,async()=>JSON.stringify({...plan,confirmation:mistaken,fallback:{...mistaken,reply:'14:32到了，老师。'}}),new AbortController().signal);
 assert.doesNotMatch(received.confirmation.reply,/14:32/);assert.equal(received.meaning.fallback,undefined);
 const due={phase:'due',title:plan.title,action:plan.action,localWhen:item.when};
 assert.deepEqual(await generateReminder(due,provider,persona,async()=>JSON.stringify({lines:[mistaken,fallback]}),new AbortController().signal),[fallback]);
});
