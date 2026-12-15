import test from 'node:test';
import assert from 'node:assert/strict';
import {deliveryKey,deliveryHistory,ReminderDeliveries,retentionMs} from '../src/reminder-context.ts';
import {buildChatContext,chatParameters} from '../../public/chat-request.js';

const at=+new Date('2030-04-10T10:15:45');
const when=at+120000;
const row={id:'wake',last:at-5000,title:'整理书架',delivery:{shownSlot:-1},meaning:{action:'原始任务详情不进入提醒记录'}};
const caption='老师，约定好的时间到了，该整理图书了。';
function fixture(t){
 const store=new Map();
 globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 t.after(()=>{delete globalThis.localStorage;});
 return store;
}
test('deliveries are minimal, de-duplicated per occurrence and never inferred from timer metadata',t=>{
 const store=fixture(t);
 const ledger=new ReminderDeliveries(at);
 assert.equal(ledger.record({...row,delivery:undefined},caption,at),undefined);
 assert.equal(ledger.record({...row,delivery:{shownSlot:0}},caption,at),undefined);
 assert.deepEqual(ledger.items,[]);
 const first=ledger.record(row,caption,at);
 assert.equal(first.saved,true);
 assert.deepEqual(Object.keys(first.entry).sort(),['at','caption','key','pending','title']);
 assert.equal(ledger.record(row,'另一句',at+30000),undefined);
 assert.equal(ledger.record({...row,delivery:{shownSlot:2}},'另一句',at+60000),undefined);
 assert.deepEqual(new ReminderDeliveries(when).items,[first.entry]);
 assert.ok(!store.get(deliveryKey).includes('原始任务详情'));
 assert.ok(ledger.record({...row,last:at+90000},'下一次',when));
 assert.equal(ledger.items.length,2);
 ledger.clear();
 assert.ok(!store.has(deliveryKey));
 assert.equal(ledger.record({...row,delivery:{shownSlot:1}},caption,when),undefined);
 assert.deepEqual(new ReminderDeliveries(when).items,[]);
});
test('10:15 delivery → reopen → 10:17 acknowledgment sends only one assistant reminder with real time',t=>{
 fixture(t);
 const session=new ReminderDeliveries(at);
 session.record({...row,id:'older',title:'上一件事'},'另一条提醒',at-2000);
 session.record(row,caption,at);
 const next=new ReminderDeliveries(when);
 const delivery=next.respond('好的。',when);
 assert.equal(delivery.caption,caption);
 const line=deliveryHistory(delivery);
 assert.equal(line.role,'assistant');
 assert.match(line.content,/2030-04-10 10:15:45/);
 assert.match(line.content,/整理书架/);
 assert.ok(line.content.includes(caption));
 assert.doesNotMatch(line.content,/上一件事|原始任务详情/);
 const body={character:'plana',text:'好的。',history:[line]};
 for(const promptMode of ['task','chat']){
  const built=buildChatContext(body,'模拟角色');
  const {messages}=chatParameters(built,{promptMode,model:'test'});
  assert.deepEqual(messages.at(-2),line);
  assert.equal(messages.at(-1).role,'user');
  assert.equal(messages.at(-1).content.includes(caption),false);
 }
 assert.equal(new ReminderDeliveries(when).respond('收到',when),undefined);
 assert.equal(new ReminderDeliveries(when).respond('刚才你提醒我做什么？',when)?.caption,caption);
});
test('new topics, old deliveries and new scheduling requests are not treated as acknowledgments',t=>{
 fixture(t);
 for(const text of ['帮我看看天气','好的，下个问题','你是谁？','帮我十分钟后提醒我整理书架','我现在就要整理书架，十分钟后提醒我喝水','有好的参考书吗']){
  const ledger=new ReminderDeliveries(at);
  ledger.clear();ledger.record(row,caption,at);
  assert.equal(ledger.respond(text,when),undefined,text);
  assert.equal(new ReminderDeliveries(when).respond('好的',when),undefined,text);
 }
 const ledger=new ReminderDeliveries(when);
 assert.equal(ledger.respond('我这就去整理书架',when)?.caption,caption);
 assert.equal(ledger.respond('刚才你提醒我做什么？',at+15*60000+1),undefined);
 assert.equal(ledger.respond('我马上去整理书架',at-1),undefined);
});
test('ledger caps size, evicts expired rows and tolerates damaged or unavailable storage',t=>{
 const store=fixture(t);
 store.set(deliveryKey,'{invalid');
 const ledger=new ReminderDeliveries(at);
 assert.deepEqual(ledger.items,[]);
 for(let i=0;i<32;i++)ledger.record({...row,last:at+i},caption,at+i);
 assert.equal(ledger.items.length,20);
 assert.equal(ledger.items[0].at,at+12);
 assert.equal(ledger.expire(at+retentionMs+12),true);
 assert.equal(ledger.items.length,19);
 assert.deepEqual(new ReminderDeliveries(at+retentionMs+31).items,[]);
 assert.equal(store.has(deliveryKey),false);
 globalThis.localStorage.setItem=()=>{throw Error('quota');};
 const fallback=new ReminderDeliveries(at);
 assert.equal(fallback.record(row,caption,at).saved,false);
 assert.equal(fallback.respond('知道了',when)?.caption,caption);
});
