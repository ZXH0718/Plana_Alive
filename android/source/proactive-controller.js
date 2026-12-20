// Shared deterministic initiative policy for desktop and Android.
function createProactiveController({ settings, observation, blocked, generate, deliver, history = () => [], now = Date.now, onError = () => {}, modelDecides = false }) {
  let active = null, task = null, pausedUntil = 0, lastCheck = null, lastInteraction = now(), stableKey = '', stableSince = now();
  let lastTopic = '', lastSpoken = 0, lastEvaluatedKey = '', lastOutcome = '', checks = 0, spoken = 0;
  const unansweredLimit = 2;
  let unanswered = 0, replyEpoch = 0, recentQuestions = [], retryUntil = 0, failures = 0;
  function interrupt() { active?.abort(); return task?.catch(() => {}); }
  function touch() { lastInteraction = now(); interrupt(); }
  // Only a submitted human chat counts as a reply, never ordinary desktop activity.
  function userMessage() { replyEpoch++; unanswered = 0; lastCheck = null; lastTopic = ''; recentQuestions = []; touch(); }
  function pause(minutes = 30) { pausedUntil = now() + minutes * 60000; touch(); }
  function resume() { pausedUntil = 0; lastCheck = null; touch(); }
  function gate(snapshot) {
    const s = settings();
    if (!s.agentEnabled) return '本机助手已关闭';
    if (!s.awarenessEnabled) return '环境感知未开启';
    if (now() < pausedUntil) return '感知和主动问话已暂停';
    if (!s.proactiveEnabled) return '正在观察，主动问话未开启';
    if (!modelDecides && unanswered >= unansweredLimit) return '已安静等待；发送聊天消息后恢复主动问话';
    const reason = blocked(); if (reason) return typeof reason === 'string' ? reason : '正在处理其他任务';
    if (!snapshot || now() - snapshot.at > Math.max(10000, (s.awarenessPollSeconds ?? 1) * 2000 + 2000)) return '等待可用窗口线索；隐私窗口会跳过';
    if (snapshot.idleSeconds >= 300) return '您已离开，暂不打扰';
    if (s.proactiveQuietFullscreen && snapshot.fullscreen) return '全屏勿扰中';
    if (/^(?:plana(?:alive)?|electron)(?:[ .-]|$)/i.test(snapshot.app)) return '角色自身窗口中，暂不主动问话';
    return '';
  }
  function waitSeconds(snapshot) {
    const s = settings(), time = now(), key = snapshot.app + '\n' + snapshot.title;
    const sceneChanged = key !== lastEvaluatedKey;
    const assessmentGap = (sceneChanged ? Math.min(15, s.proactiveInterval) : s.proactiveInterval) * 1000;
    return Math.max(0, Math.ceil(Math.max(
      retryUntil - time,
      6000 - (time - stableSince),
      lastCheck === null ? 0 : assessmentGap - (time - lastCheck),
      20000 - (time - lastInteraction),
      key === lastTopic ? (s.proactiveCooldown ?? 180) * 1000 - (time - lastSpoken) : 0
    ) / 1000));
  }
  function inspect() {
    const snapshot = observation(), reason = gate(snapshot);
    const nextCheckSeconds = reason || task ? null : waitSeconds(snapshot);
    return { reason: reason || (task ? '正在结合环境思考' : nextCheckSeconds ? `正在观察，约 ${nextCheckSeconds} 秒后判断是否开口` : '正在观察，即将判断是否开口'),
      nextCheckSeconds, lastCheck, lastOutcome, checks, spoken, unanswered, unansweredLimit: modelDecides ? null : unansweredLimit, waitingForReply: !modelDecides && unanswered >= unansweredLimit, lastObservationAt: snapshot?.at ?? null, pausedUntil };
  }
  async function tick() {
    const snapshot = observation(), time = now();
    if (gate(snapshot)) { if (active) interrupt(); stableKey = ''; return; }
    const key = snapshot.app + '\n' + snapshot.title;
    if (key !== stableKey) { stableKey = key; stableSince = time; if (active) interrupt(); return; }
    if (task || waitSeconds(snapshot) > 0) return;
    lastCheck = time; lastEvaluatedKey = key; checks++;
    const controller = new AbortController(), epoch = replyEpoch; active = controller;
    const prompt = { text: (modelDecides ? '自主判断是否对当前线索有兴趣、有值得分享或询问的内容。未获回应 '+unanswered+' 次仅作参考，不是停止条件。' : '')+'结合已授权桌面线索与对话历史，决定简短开口或保持安静；不重复催答，不编造未看到的内容。', character: 'plana', history: [...history().slice(-14), ...recentQuestions.map(q=>({role:'assistant',content:q.text}))].slice(-20) };
    task = Promise.resolve().then(async () => {
      try {
        const answer = await generate(prompt, controller.signal, { proactive: true, observation: snapshot });
        controller.signal.throwIfAborted();failures=0;retryUntil=0;
        const latest = observation();
        if (gate(latest) || latest.app + '\n' + latest.title !== key) { lastOutcome = '场景已变化，已丢弃过期问话'; return; }
        if (answer.quiet !== false) { lastOutcome = '已判断：这一轮保持安静'; return; }
        const { quiet, ...reply } = answer;
        if (await deliver(reply)) {
          spoken++;
          // A delayed renderer acknowledgement must not undo a newer human reply.
          if (epoch !== replyEpoch) return;
          lastTopic = key; lastSpoken = now(); lastInteraction = now(); unanswered++;
          recentQuestions = [...recentQuestions, {time:now(),text:String(reply.reply||'').slice(0,600)}].slice(-6);
          lastOutcome = !modelDecides && unanswered >= unansweredLimit ? '连续主动开口两次未获回应，已安静等待' : modelDecides ? '已主动开口；下一轮由 AI 决定是否继续' : '已主动开口，等待回应';
        }
        else lastOutcome = '您正在输入或忙碌，已让出对话';
      } catch (error) { if (!controller.signal.aborted) { const supplied=Number(error?.retryAfterSeconds);failures++;const delay=Number.isFinite(supplied)&&supplied>0?Math.min(86400,supplied):Math.min(900,60*2**Math.min(failures-1,4));retryUntil=now()+delay*1000;lastOutcome = `主动判断暂不可用，约 ${Math.ceil(delay)} 秒后重试`; onError(error); } else lastOutcome = '已取消过期判断'; }
      finally { if (active === controller) { active = null; task = null; } }
    });
    await task;
  }
  return { tick, inspect, interrupt, touch, userMessage, pause, resume, get pausedUntil() { return pausedUntil; }, get busy() { return Boolean(task); } };
}
if (typeof module !== "undefined" && module.exports) module.exports = { createProactiveController };
else globalThis.PlanaInitiative = { createProactiveController };
