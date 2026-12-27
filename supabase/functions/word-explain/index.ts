// Deployed as the word-explain Supabase Edge Function. No credentials in source.
declare const Deno: { env: { get(key: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): void };
const VERSION = 'glm47-en-zh-v1';
const SPOKEN_VERSION = 'spoken-study-v1';
const MODEL = 'glm-4.7-flash';
const FALLBACK_MODEL = 'glm-4.6v-flash';
const SITE = 'https://kimoji-li.github.io';
const PROJECT = Deno.env.get('SUPABASE_URL')!;
function envKey(name: string, legacy: string) {
  const values = JSON.parse(Deno.env.get(name) || '{}');
  return values.default || Object.values(values)[0] || Deno.env.get(legacy) || '';
}
const ADMIN = String(envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'));
const PUBLIC = String(envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'));
const sections = ['核心含义与常用义', '美式发音与词形', '日常口语与整句翻译', '搭配与口语短语', '近义词反义词辨析', '形近词与常见错误', '雅思口语与写作', '记忆与练习'];
const PROMPT = `你是一位严谨的英语老师，为已有一万词汇量的中文学习者讲解一个词。用自然中文解释，美式英语例句必须附整句中文，区分常用、正式、少见和专业义。参考词条只是线索，可能不完整或错误，不应逐字照搬。不要声称查阅了未提供的词典，不要编造词源、频率数字、考试分数或雅思官方词表。不确定时明确说不确定。没有自然反义词就解释没有，不凑词。只有适合雅思时才给相应例句和话题；不适合时明确说明优先学日常用法。给至少4个不同场景的原创口语句和3个搭配，近义词要解释差别，衍生词注明词性；简洁说明发音和易混词，不堆砌无用信息。只输出最终教学内容，不输出推理过程。以 JSON 输出，结构为 {"summary":"最值得记的简短中文解释","sections":[{"title":"章节名","text":"内容，可用换行"}]}。sections按这8章组织：${sections.join('；')}。总长度约1400至2200汉字，内容详实自然，例句不使用万能套话。不得输出HTML。`;
const fallbackPrompt = PROMPT.split('以 JSON 输出')[0] + '使用纯文本，不使用JSON。第一段用两三句话概括核心用法。之后严格使用以下8个独立的Markdown二级标题，每个标题后写正文：\n' + sections.map((title) => `## ${title}`).join('\n') + '\n全文约1400个汉字，英文例句后必须附整句中文翻译。';
const spokenPrompt = `为中文学习者编写一张美式口语词条。给出定性的日常口语频率（如“常见”“偏低”）并说明实际使用场景。不要编造确切词频。按常见义项分组，每组给中文义项、自然用法或搭配和1至2个原创英文例句，每句配单独的完整中文译文。按需要列出更自然的口语说法，每项说明什么时候用，并给英文例句与整句中文译文。若原词很自然或没有真正合适的替换，允许不列替换，不要硬凑。词条提示可能不完整，优先确保用法正确。限定1至4个义项、0至4个替换，以相关、易背为主。只输出JSON，不要Markdown、HTML或开场白。结构：{"frequency":"日常聊天中偏低","context":"常见于新闻和政策讨论。","uses":[{"sense":"正式制定、颁布法律","note":"常搭配 enact a law。","examples":[{"en":"The city enacted a new law.","zh":"市里颁布了一项新法律。"}]}],"alternatives":[{"phrase":"pass a law","when":"聊立法机构通过法律时。","en":"Did they finally pass that law?","zh":"他们终于通过那项法律了吗？"}]}。只讲用户消息指定的词，上面的词只是格式示例。`;

function parseTextExplanation(output: string) {
  const headings = [...output.matchAll(/^#{1,6}\s+(?:[一二三四五六七八1-8]+[.、：]\s*)?(.+?)\s*$/gm)];
  if (headings.length !== sections.length || !headings.every((heading, index) => heading[1].includes(sections[index]))) return null;
  return {
    summary: output.slice(0, headings[0].index).trim(),
    sections: headings.map((heading, index) => ({
      title: sections[index],
      text: output.slice(heading.index! + heading[0].length, headings[index + 1]?.index ?? output.length).trim(),
    })),
  };
}

async function generate(model: string, key: string, entry: { word: string; meaning: string; ipa: string; part: string }, spoken: boolean) {
  const { word, meaning, ipa, part } = entry;
  const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, thinking: { type: 'disabled' }, max_tokens: spoken ? 2600 : 6000, temperature: 0.45,
      ...(model === MODEL ? { response_format: { type: 'json_object' } } : {}),
      messages: [{ role: 'system', content: spoken ? spokenPrompt : model === MODEL ? PROMPT : fallbackPrompt }, { role: 'user', content: JSON.stringify({ word, meaning, ipa, part }) }],
    }),
    signal: AbortSignal.timeout(45000),
  });
  return { status: response.status, ok: response.ok, payload: await response.json().catch(() => null) };
}

async function database(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${PROJECT}/rest/v1/${path}`, {
    method, headers: { apikey: ADMIN, Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ADMIN}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('STORAGE');
  return response.status === 204 ? null : response.json();
}
function validate(value: unknown): value is { summary: string; sections: { title: string; text: string }[] } {
  const x = value as { summary?: unknown; sections?: unknown[] };
  return !!x && typeof x.summary === 'string' && x.summary.length > 10 && x.summary.length < 2000
    && Array.isArray(x.sections) && x.sections.length >= 6 && x.sections.length <= 12
    && x.sections.every((s) => { const a=s as {title?:unknown;text?:unknown}; return typeof a.title === 'string' && a.title.length < 100 && typeof a.text === 'string' && a.text.length > 10 && a.text.length < 8000; });
}

type SpokenExplanation = {
  frequency: string; context: string;
  uses: { sense: string; note: string; examples: { en: string; zh: string }[] }[];
  alternatives: { phrase: string; when: string; en: string; zh: string }[];
};
function validateSpoken(value: unknown): value is SpokenExplanation {
  const text = (item: unknown) => typeof item === 'string' && item.trim().length > 0 && item.length <= 800;
  const data = value as SpokenExplanation | null;
  return !!data && text(data.frequency) && text(data.context)
    && Array.isArray(data.uses) && data.uses.length >= 1 && data.uses.length <= 4
    && data.uses.every((use) => !!use && text(use.sense) && text(use.note) && Array.isArray(use.examples)
      && use.examples.length >= 1 && use.examples.length <= 2 && use.examples.every((example) => !!example && text(example.en) && text(example.zh)))
    && Array.isArray(data.alternatives) && data.alternatives.length <= 4
    && data.alternatives.every((row) => !!row && text(row.phrase) && text(row.when) && text(row.en) && text(row.zh));
}
Deno.serve(async (request) => {
  const origin = request.headers.get('origin');
  const allowed = !origin || [SITE, 'http://localhost:3000', 'http://127.0.0.1:3000', 'https://supabase.com'].includes(origin);
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowed && origin ? origin : SITE, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin', 'Cache-Control': 'no-store' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (!allowed) return reply(403, { error: '此来源暂不支持' });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply(405, { error: '请使用网站内的讲解按钮' });
  let lockPath: string | undefined;
  try {
    const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
    const adminToken = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    // The dashboard's authenticated service-role test may exercise the endpoint.
    const isAdmin = !!token && (token === ADMIN || token === adminToken);
    let userId = 'dashboard-test';
    if (!isAdmin) {
      if (!token) return reply(401, { error: '请先登录词流账号，再生成讲解' });
      const auth = await fetch(`${PROJECT}/auth/v1/user`, { headers: { apikey: PUBLIC, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
      if (!auth.ok) return reply(401, { error: '登录已过期，请重新登录' });
      userId = (await auth.json()).id;
      if (!userId) return reply(401, { error: '请重新登录' });
    }
    const raw = await request.text();
    if (raw.length > 1000) return reply(400, { error: '请求过长' });
    const input = JSON.parse(raw);
    const spoken = input?.format === 'spoken';
    const version = spoken ? SPOKEN_VERSION : VERSION;
    const word = typeof input?.word === 'string' ? input.word.trim().toLowerCase() : '';
    const rank = input?.rank;
    if (!/^[a-z][a-z'-]{0,23}$/.test(word) || !Number.isInteger(rank) || rank < 1 || rank > 25000) return reply(400, { error: '请等待词库载入后，再点击单词' });
    if (spoken) {
      const rows = await database(`lexiflow_ai_cache?word=eq.${encodeURIComponent(word)}&version=eq.${version}&select=content`);
      if (validateSpoken(rows?.[0]?.content)) return reply(200, { content: rows[0].content, cached: true, version });
      if (input.lookupOnly === true) return reply(200, { content: null, version });
    }
    const chunk = String(Math.floor((rank - 1) / 1000)).padStart(2, '0');
    // Load trusted dictionary context from this website, not caller-supplied definitions.
    const catalog = await fetch(`${SITE}/lexiflow/data/words-basic/${chunk}.json`, { signal: AbortSignal.timeout(15000) });
    if (!catalog.ok) return reply(503, { error: '词库暂时无法读取，请稍后重试' });
    const entry = (await catalog.json()).find((item: { word: string; rank: number }) => item.word === word && item.rank === rank);
    if (!entry) return reply(400, { error: '词条信息不匹配，请刷新网站重试' });
    const reserved = await database('rpc/lexiflow_ai_reserve', 'POST', { p_word: word, p_version: version, p_user: userId });
    if (reserved.status === 'cached') return reply(200, { content: reserved.content, cached: true, model: reserved.content.model || MODEL, version });
    if (reserved.status === 'busy') return reply(409, { error: '这个词正在生成中，请约一分钟后再点一次' });
    if (reserved.status === 'limit') return reply(429, { error: '今天的新讲解额度已用完，明天再来；已缓存的讲解仍可查看' });
    if (reserved.status !== 'generate' || !reserved.claim) throw new Error('STORAGE');
    lockPath = `lexiflow_ai_cache?word=eq.${encodeURIComponent(word)}&version=eq.${version}&claim=eq.${reserved.claim}`;
    const key = Deno.env.get('ZHIPU_API_KEY');
    if (!key) throw new Error('KEY');
    let model = MODEL;
    let result = await generate(model, key, entry, spoken);
    if (result.status === 429 && ['1302', '1305'].includes(String(result.payload?.error?.code))) {
      model = FALLBACK_MODEL;
      result = await generate(model, key, entry, spoken);
    }
    if (!result.ok) {
      const code = String(result.payload?.error?.code ?? '');
      if (result.status === 429) {
        const reason = code === '1305' ? '免费模型当前请求量较大，请稍后重试' : code === '1302' ? '智谱账号触发速率限制，请稍后重试' : '智谱暂时拒绝生成请求，请检查免费模型额度或稍后重试';
        return reply(429, { error: reason + (/^[0-9]{4,6}$/.test(code) ? `（智谱错误码 ${code}）` : '') });
      }
      if (result.status === 401) throw new Error('KEY');
      console.warn('Model rejected request', model, result.status, /^[0-9]{4,6}$/.test(code) ? code : '');
      return reply(503, { error: '智谱模型暂时无法生成，请稍后重试' });
    }
    const choice = result.payload?.choices?.[0];
    if (choice?.finish_reason !== 'stop') throw new Error('FORMAT');
    const text = (choice.message?.content || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    const content = spoken || model === MODEL ? JSON.parse(text) : parseTextExplanation(text);
    if (spoken ? !validateSpoken(content) : !validate(content)) throw new Error('FORMAT');
    const rows = await database(lockPath, 'PATCH', { content: { ...content, model }, locked_until: null, claim: null });
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error('STORAGE');
    lockPath = undefined;
    return reply(200, { content, cached: false, model, version });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const message = code === 'KEY' ? 'AI密钥未配置或不可用，请联系站点维护者'
      : code === 'STORAGE' ? '讲解缓存尚未就绪，请稍后再试'
      : code === 'FORMAT' || error instanceof SyntaxError ? '这次讲解未完整生成，请重试'
      : '生成暂时失败或超时，请稍后再试（不会转用付费模型）';
    return reply(503, { error: message });
  } finally {
    if (lockPath) {
      try { await database(lockPath, 'DELETE'); } catch { /* The lock expires if storage is unavailable. */ }
    }
  }
});
