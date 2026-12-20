import { emotionProfiles, haloLabels } from './emotions.js';
import { normalizeDesktopCalls, desktopBudget, availableDesktopTools } from './desktop-agent.js';

export function normalizeControl(value = {}, character = 'plana') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('control 必须为对象');
  const control = { emotion: 'neutral', intensity: 0.5, gazeX: 0, gazeY: 0, actions: [] };
  const ranges = { intensity: [0, 1], headTilt: [-15, 15], bodyLean: [-8, 8], gazeX: [-1, 1], gazeY: [-1, 1], haloLift: [-60, 60], haloRotation: [-30, 30], blush: [-1, 1], sweat: [-1, 1], tears: [-1, 1] };
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'emotion') {
      if (typeof entry !== 'string' || !Object.hasOwn(emotionProfiles, entry)) throw new Error('control.emotion 无效');
    } else if (key === 'halo') {
      if (typeof entry !== 'string' || !Object.hasOwn(haloLabels, entry)) throw new Error('control.halo 无效');
    } else if (key === 'actions') {
      if (!Array.isArray(entry) || entry.length > 2 || new Set(entry).size !== entry.length || entry.some(a => !['blink', 'pat'].includes(a))) throw new Error('control.actions 仅允许不重复的 blink / pat');
    } else if (Object.hasOwn(ranges, key)) {
      const [min, max] = ranges[key];
      if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < min || entry > max) throw new Error(`control.${key} 超出范围`);
      if (['blush', 'sweat', 'tears'].includes(key) && entry < 0 && entry !== -1) throw new Error(`control.${key} 负数仅允许 -1`);
      if (key === 'tears' && character === 'plana' && entry > 0) throw new Error('普拉娜没有独立眼泪素材');
    } else throw new Error(`不允许的角色控制字段：${key}`);
    control[key] = entry;
  }
  return control;
}

export function normalizeEngagement(value = {}, previous = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['interest', 'deepDiscussion', 'sentenceLimit'].includes(key))) throw new Error('engagement 格式无效');
  const interest = value.interest ?? 0.45;
  const deepDiscussion = value.deepDiscussion ?? previous.deepDiscussion ?? false;
  if (typeof interest !== 'number' || !Number.isFinite(interest) || interest < 0.1 || interest > 1 || typeof deepDiscussion !== 'boolean') throw new Error('兴趣值须为 0.1–1，深入讨论状态须为布尔值');
  if (value.sentenceLimit !== undefined && ![4, 6, 8].includes(value.sentenceLimit)) throw new Error('回复句数上限无效');
  const naturalLimit = interest >= 0.8 ? 8 : interest >= 0.6 ? 6 : 4;
  const retainedLimit = [6, 8].includes(previous.sentenceLimit) ? previous.sentenceLimit : 8;
  return { interest, deepDiscussion, sentenceLimit: deepDiscussion ? Math.max(naturalLimit, retainedLimit) : naturalLimit };
}

export function decodeChatResponse(content, character, previousEngagement, desktop) {
  let data;
  try { data = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw new Error('聊天模型未返回有效协议 JSON，请检查系统提示词'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('聊天回复必须为 JSON 对象');
  const allowed = ['reply', 'speech', 'control', 'emotion', 'intensity', 'segments', 'engagement', ...(desktop ? ['tools', ...(desktop.proactive ? ['quiet'] : [])] : [])];
  if (Object.keys(data).some(key => !allowed.includes(key))) throw new Error('聊天回复包含未知顶层字段');
  for (const key of ['reply', 'speech']) if (typeof data[key] !== 'string' || !data[key].trim() || data[key].length > 2000) throw new Error(`${key} 须为 1–2000 字的纯文本`);
  // Accept the previous two-field control format while always returning the new envelope.
  if (Object.hasOwn(data, 'control') && (Object.hasOwn(data, 'emotion') || Object.hasOwn(data, 'intensity'))) throw new Error('控制字段不能同时位于顶层和 control 内');
  const legacy = {};
  if (Object.hasOwn(data, 'emotion')) legacy.emotion = data.emotion;
  if (Object.hasOwn(data, 'intensity')) legacy.intensity = data.intensity;
  const answer = { reply: data.reply.trim(), speech: data.speech.trim(), control: normalizeControl(Object.hasOwn(data, 'control') ? data.control : legacy, character) };
  if (desktop) {
    answer.tools = normalizeDesktopCalls(data.tools ?? []);
    if (answer.tools.some(call => !availableDesktopTools(desktop).includes(call.name))) throw Error('本机未提供此工具');
    if (desktop.round === desktopBudget(desktop) && answer.tools.length) throw Error('本机工具次数已用完');
    if (desktop.proactive) {
      if (typeof data.quiet !== 'boolean' || (data.quiet && answer.tools.length) || answer.tools.some(call => !['time', 'system_info', 'current_context'].includes(call.name))) throw Error('主动观察协议无效');
      answer.quiet = data.quiet;
    }
  }
  const engagement = normalizeEngagement(data.engagement ?? {}, previousEngagement);
  if (Object.hasOwn(data, 'engagement') || previousEngagement) answer.engagement = engagement;
  if (Object.hasOwn(data, 'segments')) {
    if (!Array.isArray(data.segments) || data.segments.length < 1 || data.segments.length > engagement.sentenceLimit) throw new Error(`segments 须含 1–${engagement.sentenceLimit} 组对应短句`);
    answer.segments = data.segments.map(part => {
      if (!part || typeof part !== 'object' || Array.isArray(part) || Object.keys(part).some(key => !['reply', 'speech', 'control'].includes(key))) throw new Error('语句分段仅允许 reply、speech 和可选 control');
      for (const key of ['reply', 'speech']) if (typeof part[key] !== 'string' || !part[key].trim() || part[key].length > 240) throw new Error('每段文本须为 1–240 字');
      return { reply: part.reply.trim(), speech: part.speech.trim(), ...(Object.hasOwn(part,'control')?{control:normalizeControl(part.control,character)}:{}) };
    });
    const compact = text => text.replace(/\s+/gu, '');
    for (const key of ['reply', 'speech']) if (compact(answer.segments.map(part => part[key]).join('')) !== compact(answer[key])) throw new Error('分段内容须与完整回复一致');
  }
  return answer;
}
