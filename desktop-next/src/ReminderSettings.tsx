import {useState,useSyncExternalStore,type FormEvent} from 'react';
import {Bell,Play,Plus} from 'lucide-react';
import {TacticalSelect} from './TacticalSelect';
import {asLocalInput,kinds,readReminders,reminderAt,scheduledReminderAt,reminderLine,saveReminders,subscribeReminders,type Kind,type Reminder} from './reminders';
import {native} from './native';
const fresh=():Reminder=>({id:'',title:'',kind:'auto',custom:'',when:asLocalInput(new Date(Date.now()+5*60000)),daily:false,voice:true,last:0});
const date=(time:number)=>new Date(time).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
export function ReminderSettings({notify,preview,busy}:{notify:(s:string)=>void;preview:(r:Reminder)=>Promise<void>;busy:boolean}){
 const rows=useSyncExternalStore(subscribeReminders,readReminders);
 const [edit,setEdit]=useState<Reminder|null>(null);const [error,setError]=useState('');
 const [deleting,setDeleting]=useState<string|null>(null);
 function write(next:Reminder[],message:string){try{saveReminders(next);notify(message);return true;}catch{setError('无法写入本机提醒。');return false;}}
 function update(patch:Partial<Reminder>){setError('');setEdit(old=>old&&({...old,...patch}));}
 function save(event:FormEvent){
  event.preventDefault();if(!edit||!native)return;
  const title=edit.title.trim(),when=reminderAt(edit.when),rows=readReminders(),prev=rows.find(r=>r.id===edit.id);
  if(!title){setError('请填写提醒内容。');return;}
  if(edit.id&&!prev){setError('这条提醒已结束或被删除。');return;}
  const entered=edit.when.length===19&&edit.when.endsWith(':00')?edit.when.slice(0,-3):edit.when;
  const previous=prev?(prev.daily?prev.when:asLocalInput(new Date(scheduledReminderAt(prev)),true)):undefined;
  const unchanged=!!prev&&prev.daily===edit.daily&&previous===entered;
  if(!Number.isFinite(when)||asLocalInput(new Date(when),true)!==edit.when.replace(/:00$/,(tail,offset)=>offset===16?'':tail)||(!unchanged&&when<=Date.now())){setError('请选择一个有效的未来日期和时间。');return;}
  if(!prev&&rows.length>=64){setError('最多保存 64 条提醒，请先删除一条。');return;}
  if(edit.meaning&&!edit.meaning.action.trim()){setError('请填写到点要做的事。');return;}
  const item={...edit,title,custom:edit.custom.trim(),id:prev?.id??crypto.randomUUID(),when:unchanged?prev!.when:edit.when,dueAt:edit.daily?undefined:unchanged?scheduledReminderAt(prev!):when,delivery:unchanged?prev!.delivery:undefined,lastDay:unchanged?prev!.lastDay:undefined,last:unchanged?prev!.last:0};
  if(write(prev?rows.map(r=>r.id===item.id?item:r):[...rows,item],'提醒已保存')){setEdit(null);setError('');}
 }
 return <div className="settings-stack"><section className="card reminder-card">
  <div className="card-heading"><h2><Bell size={16}/> 定时任务</h2><div className="reminder-actions"><details className="card-help"><summary aria-label="定时任务说明">说明</summary><p>可在聊天中直接说何时提醒、要做什么。确认前不会保存。创建时，自定义文字模型会读取相关请求并总结标题；到点仅发送本条任务的摘要和时间。开启语音或试听时，台词会发送至已配置的语音服务。</p></details><button className="button" disabled={!native||!!edit} onClick={()=>{setError('');setDeleting(null);setEdit(fresh());}}><Plus size={15}/>新增提醒</button></div></div>
  <p className="feature-status">按电脑本地时间，每 30 秒提醒一次，满 5 分钟或你发消息即停。一次性提醒结束后自动移除。收进托盘仍有效。退出或休眠期间错过的一次性提醒，会在软件恢复后补报。</p>
  {edit&&<form className="reminder-form" onSubmit={save}>
   <label>提醒内容<input required maxLength={80} placeholder="例如：取快递" value={edit.title} onChange={e=>update({title:e.target.value})}/></label>
   <div className="two-columns"><label>{edit.daily?'首次提醒时间':'提醒时间'}<input required type="datetime-local" step={1} value={edit.when} onChange={e=>update({when:e.target.value})}/></label>
   <label>重复<TacticalSelect value={edit.daily?'daily':'once'} onChange={e=>update({daily:e.target.value==='daily'})}><option value="once">仅一次</option><option value="daily">每天</option></TacticalSelect></label></div>
   <label>提醒类型<TacticalSelect value={edit.kind} onChange={e=>update({kind:e.target.value as Kind})}>{Object.entries(kinds).map(([id,label])=><option key={id} value={id}>{label}</option>)}</TacticalSelect></label>
   {edit.meaning&&<label>到点要做的事<textarea required maxLength={160} rows={2} value={edit.meaning.action} onChange={e=>update({meaning:{v:1,action:e.target.value}})}/></label>}
   <label>自定义日语台词（可选）<textarea maxLength={120} rows={2} placeholder="先生、そろそろ復習を始めましょう。" value={edit.custom} onChange={e=>update({custom:e.target.value})}/></label>
   <label className="setting-row"><span><strong>到点用普拉娜的声音播报</strong><small>播报或试听时，台词会发送到当前语音服务。</small></span><input className="switch" role="switch" type="checkbox" checked={edit.voice} onChange={e=>update({voice:e.target.checked})}/></label>
   {edit.meaning&&!edit.custom.trim()?<small>到点台词由普拉娜临场生成；试听使用备用台词。{edit.meaning.fallback?.reply}</small>:<small>气泡预览：{reminderLine(edit).caption}<br/>语音台词：{reminderLine(edit).voice}</small>}
   <div className="reminder-actions"><button className="button" type="button" disabled={!native||busy||!edit.title.trim()} onClick={()=>void preview(edit)}><Play size={14}/>试听</button><button className="button" type="button" onClick={()=>{setEdit(null);setError('');}}>取消</button><button className="button" type="submit">保存</button></div>
  </form>}
  {error&&<p role="alert">{error}</p>}
  {!rows.length&&!edit&&<p>还没有提醒。</p>}
  {rows.slice().sort((a,b)=>Number(!!a.last&&!a.daily)-Number(!!b.last&&!b.daily)||scheduledReminderAt(a)-scheduledReminderAt(b)).map(r=><div className="setting-row reminder-row" key={r.id}><span><strong>{r.title}</strong><small>{r.daily?'每天 '+r.when.slice(11):date(scheduledReminderAt(r))}{r.last?(r.daily?' · 最近：':' · 已到期：')+date(r.last):''}{r.voice?' · 普拉娜语音':' · 仅文字'}{r.meaning&&!r.custom?' · 模型台词':''}</small></span><span className="reminder-actions">{deleting===r.id?<><button className="button" onClick={()=>setDeleting(null)}>取消</button><button className="button" onClick={()=>{if(write(readReminders().filter(x=>x.id!==r.id),'提醒已删除'))setDeleting(null);}}>确认删除</button></>:<><button className="button" disabled={!!edit} onClick={()=>{setEdit(r.daily?r:{...r,when:asLocalInput(new Date(scheduledReminderAt(r)),true)});setError('');}}>编辑</button><button className="button" disabled={!!edit} onClick={()=>setDeleting(r.id)}>删除</button></>}</span></div>)}
 </section></div>;
}
