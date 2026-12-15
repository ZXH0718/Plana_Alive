import type {Message} from './engine';

const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const calendar=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'numeric',day:'numeric'});
const full=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});

export function MessageAuthor({role,at,kind}:Pick<Message,'role'|'at'|'kind'>){
  const name=role==='assistant'?'✧ 普拉娜':'老师';
  const date=new Date(at);
  if(!Number.isFinite(at)||!Number.isFinite(date.getTime()))return <span className="message-author">{name}</span>;
  const day=calendar.format(date);
  const title=full.format(date);
  return <span className="message-author">{name}
    <time className="message-time" dateTime={date.toISOString()} title={title} aria-label={title}>
      {day===calendar.format(Date.now())?clock.format(date):day+' '+clock.format(date)}
    </time>
    {kind==='reminder'&&role==='assistant'&&<span className="message-task-tag">定时任务</span>}
  </span>;
}
