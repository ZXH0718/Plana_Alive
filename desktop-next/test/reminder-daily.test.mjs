import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ReminderRepeats, decodeReminders, readReminders, saveReminders, reminderAt, stillDue,
} from '../src/reminders.ts';

const when='2026-12-13T10:00';
const daily={id:'d',title:'喝水',kind:'water',custom:'',when,daily:true,voice:true,last:0};
// On Windows, deleting TZ alone leaves Node's current zone unchanged.
const initialZone=process.env.TZ??Intl.DateTimeFormat().resolvedOptions().timeZone;
const at=reminderAt(when);
const tomorrow=reminderAt('2026-12-14T10:00');

// Reload serialized storage, not scheduler objects or in-process cache.
function fixture(initial=[daily]){
  let queue=new ReminderRepeats(), rows=initial;
  const store=next=>{rows=decodeReminders(JSON.stringify(next));};
  return {
    get rows(){return rows;},
    restart(){store(rows);queue=new ReminderRepeats();},
    pulse:(time,ready=true,limit=1)=>queue.pulse(rows,time,ready,store,limit),
    shown:(due,time)=>queue.shown(due,rows,store,time),
    dismiss:()=>queue.dismiss(rows,store),
    store,
  };
}

test('daily: restart 35s after dispatch before any caption retries only the current slot',()=>{
  const f=fixture();
  const first=f.pulse(at);
  assert.equal(first.length,1);
  f.restart();
  assert.deepEqual(f.pulse(at+32000,false),[]);
  const retry=f.pulse(at+35000);
  assert.deepEqual(retry.map(d=>[d.row.id,d.slot,d.deadline]),[['d',1,at+300000]]);
  assert.equal(f.rows[0].delivery.shownSlot,-1);
  f.shown(retry,at+42000);
  f.restart();
  assert.deepEqual(f.pulse(at+60000),[]);
  assert.deepEqual(f.pulse(at+71999),[]);
  assert.equal(f.pulse(at+72000)[0].slot,2);
});

test('daily: storage round trip keeps the real display time, then dismisses today only',t=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  let stored=null;
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem(_key,data){stored=data;},getItem(){return stored;},
  }});
  t.after(()=>{if(before)Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage;});
  const reload=()=>{stored+=' ';return readReminders();}; // evict the string cache
  saveReminders([daily]);
  let queue=new ReminderRepeats();
  const due=queue.pulse(reload(),at,true,saveReminders);
  assert.equal(reload()[0].delivery.shownSlot,-1);
  queue.shown(due,reload(),saveReminders,at+28000);
  queue=new ReminderRepeats();
  assert.deepEqual(reload()[0].delivery,{start:at,shownSlot:0,shownAt:at+28000});
  assert.deepEqual(queue.pulse(reload(),at+35000,true,saveReminders),[]);
  queue.dismiss(reload(),saveReminders);
  const rows=reload();
  assert.equal(rows.length,1);
  assert.equal(rows[0].lastDay,'2026-12-13');
  assert.equal(rows[0].delivery,undefined);
  assert.equal(stillDue(rows[0],due[0]),false);
  assert.deepEqual(new ReminderRepeats().pulse(rows,at+90000,true,saveReminders),[]);
  assert.equal(new ReminderRepeats().pulse(rows,tomorrow,true,saveReminders)[0].slot,0);
});

test('daily: per-display spacing and the original five-minute deadline survive repeated restarts',()=>{
  const f=fixture();
  for(let i=0;i<10;i++){
    const t=at+i*30000;
    const due=f.pulse(t);
    assert.deepEqual(due.map(x=>x.slot),[i]);
    f.shown(due,t);
    f.restart();
    assert.deepEqual(f.pulse(t+29999),[]);
  }
  assert.deepEqual(f.pulse(at+300000),[]);
  assert.equal(f.rows.length,1);
  assert.equal(f.rows[0].delivery,undefined);
  assert.equal(f.pulse(tomorrow)[0].slot,0);
});

test('daily: no stale catch-up window after expiry, even if dispatch never completed',()=>{
  const f=fixture();
  f.pulse(at);
  f.restart();
  assert.deepEqual(f.pulse(at+300000),[]);
  assert.deepEqual(f.pulse(at+8*3600000),[]);
  assert.equal(f.rows[0].delivery,undefined);
  assert.equal(f.pulse(tomorrow+5000)[0].slot,0);
  const legacy=fixture([{...daily,last:at,lastDay:'2026-12-13'}]);
  assert.deepEqual(legacy.pulse(at+35000),[]);
});

test('daily: cancelling an unseen dispatch preserves it and queued daily or one-off jobs',()=>{
  const f=fixture([daily,{...daily,id:'other'},{...daily,id:'once',daily:false}]);
  const [selected]=f.pulse(at);
  assert.equal(selected.row.id,'d');
  assert.equal(f.rows[1].last,0);
  f.dismiss();
  f.shown([selected],at+1000);
  assert.equal(f.rows[0].delivery.shownSlot,-1);
  f.restart();
  for(const [id,delay] of [['d',2000],['other',3000],['once',5000]]){
    const due=f.pulse(at+delay);
    assert.equal(due[0].row.id,id);
    f.shown(due,at+delay);
    f.dismiss();
    f.restart();
  }
  assert.deepEqual(f.rows.map(x=>x.id),['d','other']);
  assert.deepEqual(f.pulse(at+60000),[]);
  assert.deepEqual(f.pulse(tomorrow,true,2).map(x=>x.row.id),['d','other']);
});

for(const repeat of [false,true])test(`in-flight ${repeat?'daily':'one-off'} dispatch retries in the same slot, but not after display`,()=>{
  const f=fixture([{...daily,daily:repeat}]);
  const interrupted=f.pulse(at);
  f.dismiss();
  assert.equal(f.rows[0].delivery.shownSlot,-1);
  assert.deepEqual(f.pulse(at+500,false),[]);
  const retry=f.pulse(at+1000);
  assert.deepEqual(retry.map(d=>[d.slot,d.deadline]),[[0,at+300000]]);
  // A late callback from the cancelled attempt must not acknowledge its replacement.
  f.shown(interrupted,at+1100);
  assert.equal(f.rows[0].delivery.shownSlot,-1);
  assert.deepEqual(f.pulse(at+1200,false),[]);
  f.shown(retry,at+1500);
  assert.equal(f.rows[0].delivery.shownAt,at+1500);
  assert.deepEqual(f.pulse(at+31000),[]);
  assert.equal(f.pulse(at+31500)[0].slot,1);
  // Interrupting a repeat, unlike a first attempt, really ends this round.
  f.dismiss();
  assert.equal(f.rows.length,repeat?1:0);
  f.restart();
  assert.deepEqual(f.pulse(at+60000),[]);
  assert.equal(f.pulse(tomorrow).length,repeat?1:0);
});

test('daily: time-zone changes neither restart the five-minute window nor replay the same local date',()=>{
  const original=process.env.TZ;
  try{
    process.env.TZ='Asia/Tokyo';
    const t=reminderAt(when),f=fixture();
    const due=f.pulse(t);
    f.shown(due,t+10000);
    process.env.TZ='Asia/Shanghai';
    f.restart();
    assert.deepEqual(f.pulse(t+35000),[]);
    assert.equal(f.pulse(t+40000)[0].deadline,t+300000);
    assert.deepEqual(f.pulse(reminderAt(when)),[]);
    f.restart();
    assert.equal(f.pulse(reminderAt('2026-12-14T10:00'))[0].slot,0);
  }finally{process.env.TZ=initialZone;if(original===undefined)delete process.env.TZ;}
});

test('daily: a reservation write failure is retried; a failed dismissal stays pending',()=>{
  let rows=[daily];
  const queue=new ReminderRepeats(),store=next=>{rows=decodeReminders(JSON.stringify(next));};
  const fail=()=>{throw new Error('disk full');};
  assert.throws(()=>queue.pulse(rows,at,true,fail),/disk full/);
  assert.equal(queue.pending,false);
  assert.equal(rows[0].last,0);
  const due=queue.pulse(rows,at+1000,true,store);
  assert.equal(due.length,1);
  queue.shown(due,rows,store,at+1500);
  assert.throws(()=>queue.dismiss(rows,fail),/disk full/);
  assert.deepEqual(queue.pulse(rows,at+35000,true,store),[]);
  assert.equal(rows[0].delivery,undefined);
  assert.deepEqual(new ReminderRepeats().pulse(rows,at+60000,true,store),[]);
});

test('daily: replay cannot acknowledge a rescheduled job, and invalid markers do not reopen a day',()=>{
  const f=fixture();
  const old=f.pulse(at);
  f.store([{...daily,when:'2026-12-13T10:01'}]);
  f.shown(old,at+5000);
  assert.equal(f.rows[0].last,0);
  const [newJob]=f.pulse(at+60000);
  assert.equal(newJob.slot,0);
  f.shown(old,at+61000);
  assert.equal(f.rows[0].delivery.shownSlot,-1);
  const malformed={...daily,last:at,lastDay:'2026-12-13',delivery:{start:at+30000,shownSlot:0}};
  f.store([malformed]);
  f.restart();
  assert.deepEqual(f.pulse(at+90000),[]);
  assert.equal(f.rows[0].delivery,undefined);
});

test('daily: a near-midnight occurrence can finish after midnight without consuming the new day',()=>{
  const item={...daily,when:'2026-12-13T23:59:50'};
  const t=reminderAt(item.when),f=fixture([item]);
  f.shown(f.pulse(t),t);
  f.restart();
  assert.equal(f.pulse(t+30000)[0].slot,1);
  f.dismiss();
  assert.equal(f.rows[0].lastDay,'2026-12-13');
  assert.equal(f.pulse(reminderAt('2026-12-14T23:59:50'))[0].slot,0);
});

test('daily: crossing the date line backwards cannot replay a date already passed',()=>{
  const original=process.env.TZ;
  try{
    process.env.TZ='Pacific/Kiritimati';
    const f=fixture();
    for(const date of ['2026-12-13','2026-12-14']){
      const t=reminderAt(date+'T10:00');
      const due=f.pulse(t);
      assert.equal(due.length,1);
      f.shown(due,t);
      f.dismiss();
    }
    process.env.TZ='Pacific/Pago_Pago';
    f.restart();
    assert.deepEqual(f.pulse(reminderAt('2026-12-13T10:00')),[]);
    assert.deepEqual(f.pulse(reminderAt('2026-12-14T10:00')),[]);
    assert.equal(f.pulse(reminderAt('2026-12-15T10:00'))[0].slot,0);
  }finally{process.env.TZ=initialZone;if(original===undefined)delete process.env.TZ;}
});
