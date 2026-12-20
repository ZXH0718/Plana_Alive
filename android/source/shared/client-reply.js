import {decodeChatResponse} from './chat-protocol.js';

// Validate locally with the same envelope and sentence rules as the legacy server.
export function validateClientReply(content,character,built,desktop){
  if(typeof content!=='string'||!content.trim()||content.length>24000)throw Error('模型回复须为 1–24000 字');
  let answer;
  try{answer=decodeChatResponse(content,character,built.engagement,desktop);}
  catch(error){
    if(error.message!=='分段内容须与完整回复一致')throw error;
    const value=JSON.parse(content.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
    for(const key of ['reply','speech'])value[key]=value.segments.map(p=>p[key].trim()).join('');
    answer=decodeChatResponse(JSON.stringify(value),character,built.engagement,desktop);
  }
  if(built.livePerformance&&(!answer.segments||answer.segments.length<built.liveMinimumSegments||answer.segments.some(p=>!p.control)))throw Error('直播回复须满足分句数量并逐句提供表演控制');
  if(built.companionPerformance&&(!answer.segments||answer.segments.some(p=>!p.control)))throw Error('角色回复须逐句提供表演控制');
  return answer;
}
