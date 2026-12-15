import test from 'node:test';
import assert from 'node:assert/strict';
import {asLocalInput,decodeReminders,occurrence,reminderAt,reminderLine,readReminders,saveReminders} from '../src/reminders.ts';
const row={id:'a',title:'复习英语',kind:'auto',custom:'',when:'2026-12-10T18:00',daily:false,voice:true,last:0};
test('one-time reminder fires once, including after profile reload',()=>{
 const time=reminderAt(row.when);
 assert.equal(occurrence(row,time-1),null);
 assert.equal(occurrence(row,time),time);
 assert.equal(occurrence(decodeReminders(JSON.stringify([{...row,last:time}]))[0],time+10000),null);
});
test('daily recurrence uses local calendar date and never repeats same day',()=>{
 const first=reminderAt(row.when),daily={...row,daily:true,last:first};
 const next=reminderAt('2026-12-11T18:00');
 assert.equal(occurrence(daily,next-1),null);
 assert.equal(occurrence(daily,next+9000),next);
 assert.equal(asLocalInput(new Date(next)),'2026-12-11T18:00');
 assert.equal(occurrence(daily,reminderAt('2026-12-15T07:00')),reminderAt('2026-12-14T18:00'));
});
test('different tasks choose different Japanese speech, with custom override',()=>{
 const a=reminderLine(row),b=reminderLine({...row,title:'喝水'});
 assert.match(a.voice,/英語の復習/);assert.match(b.voice,/水を飲む/);assert.notEqual(a.voice,b.voice);
 assert.match(a.caption,/复习英语/);assert.equal(reminderLine({...row,custom:'先生、こんにちは。'}).voice,'先生、こんにちは。');
 assert.match(reminderLine({...row,title:'论文提交'}).voice,/提出/);
 const one=reminderLine({...row,title:'给项目 A 充电'}),two=reminderLine({...row,title:'给项目 B 充电'});
 assert.match(one.voice,/项目 A 充电/);assert.match(two.voice,/项目 B 充电/);
 assert.notEqual(one.caption,two.caption);assert.equal(one.language,'auto');
 assert.match(reminderLine({...row,title:'取快递'}).caption,/取件码/);
 assert.equal(reminderLine({...row,title:'听日语广播'}).language,'ja');
 assert.equal(reminderLine({...row,custom:'先生、こんにちは。'}).caption,'先生、こんにちは。');
});
test('local store persists independently, filters malformed and duplicate records',()=>{
 const s=new Map();globalThis.localStorage={getItem:k=>s.get(k)??null,setItem:(k,v)=>s.set(k,v)};
 saveReminders([row]);assert.deepEqual(readReminders(),[row]);
 assert.equal(decodeReminders(s.get('plana-reminders-v1')).length,1);
 assert.deepEqual(decodeReminders(JSON.stringify([null,row,row,{...row,kind:'constructor'}])),[row]);
 assert.deepEqual(decodeReminders('{'),[]);
 delete globalThis.localStorage;
});
