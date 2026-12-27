'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cloudClient, CLOUD_URL, CLOUD_PUBLIC_KEY } from './cloud-client';
import type { WordEntry } from './words';

type Explanation = { summary: string; sections: { title: string; text: string }[] };
type Result = { content: Explanation; cached: boolean; model: string; version: string };
const VERSION = 'glm47-en-zh-v1';
export function validExplanation(value: unknown): value is Explanation {
  const data = value as Explanation;
  return !!data && typeof data.summary === 'string' && Array.isArray(data.sections) && data.sections.length >= 6
    && data.sections.every((section) => typeof section.title === 'string' && typeof section.text === 'string');
}
export default function AiExplanation({ entry, autoOpen, signedIn }: { entry: WordEntry; autoOpen: boolean; signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [expandAll, setExpandAll] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const requested = useRef(false);
  const cacheKey = `lexiflow-ai-${VERSION}-${entry.word}`;

  const load = useCallback(async () => {
    setOpen(true);
    if (requested.current) return;
    setMessage(''); setNeedsLogin(false);
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
      if (cached?.version === VERSION && validExplanation(cached.content)) { setResult({ ...cached, cached: true }); return; }
    } catch { /* Corrupt or unavailable local cache: try cloud without clearing other data. */ }
    if (!entry.rank) { setMessage('词库正在载入，请稍后再点一次。'); return; }
    requested.current = true;
    setLoading(true);
    const abort = new AbortController(); controller.current = abort;
    const timeout = window.setTimeout(() => abort.abort(), 105000);
    try {
      const { data, error } = await cloudClient().auth.getSession();
      if (error || !data.session) { setNeedsLogin(true); setMessage('请先登录词流账号，再生成新的讲解。'); return; }
      const response = await fetch(`${CLOUD_URL}/functions/v1/word-explain`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CLOUD_PUBLIC_KEY, Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ word: entry.word, rank: entry.rank }), signal: abort.signal,
      });
      const payload = await response.json() as Partial<Result> & { error?: string };
      if (!response.ok) {
        if (response.status === 401) setNeedsLogin(true);
        throw new Error(payload.error || (response.status === 404 ? 'AI服务尚未部署完成，请稍后再试。' : 'AI服务暂时不可用，请稍后重试。'));
      }
      if (payload.version !== VERSION || !validExplanation(payload.content)) throw new Error('讲解格式不完整，请重试。');
      if (abort.signal.aborted) return;
      setResult({ content: payload.content, cached: payload.cached === true, model: payload.model || 'glm-4.7-flash', version: payload.version });
      try { localStorage.setItem(cacheKey, JSON.stringify(payload)); } catch { /* Cloud cache remains available. */ }
    } catch (error) {
      if (controller.current !== abort) return;
      setMessage(abort.signal.aborted ? '这次等待时间较长，请稍后重试；不会自动调用收费模型。' : (error as Error).message || '网络暂时不可用，请重试。');
    } finally {
      window.clearTimeout(timeout);
      requested.current = false;
      if (controller.current === abort) setLoading(false);
    }
  }, [cacheKey, entry.rank, entry.word]);
  useEffect(() => {
    if (autoOpen) void load();
  }, [autoOpen, load]);
  useEffect(() => () => { controller.current?.abort(); controller.current = null; }, []);
  useEffect(() => {
    if (open && needsLogin && signedIn) void load();
  }, [open, needsLogin, signedIn, load]);

  return <section className="ai-explanation" aria-label={`${entry.word}的AI深度讲解`} onTouchStart={(event) => event.stopPropagation()} onTouchEnd={(event) => event.stopPropagation()}>
    <div className="ai-heading">
      <button type="button" className="ai-open" aria-expanded={open} aria-controls="ai-explanation-content" onClick={() => open ? setOpen(false) : void load()}>
        <strong>AI 深度讲解</strong><span>{open ? '收起讲解' : '点一下，全面理解这个词'}</span>
      </button>
      <small>免费模型 · 按需生成</small>
    </div>
    {open && <div id="ai-explanation-content" className="ai-content">
      {loading && <p role="status" className="ai-loading">正在整理词义、自然例句和用法辨析，首次生成可能需要约一分钟…</p>}
      {message && <div role="status"><p>{message}</p>{needsLogin ? <button type="button" onClick={() => {
        const panel = document.getElementById('account-panel') as HTMLDetailsElement | null;
        if (panel) { panel.open = true; panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      }}>打开账号登录</button> : <button type="button" onClick={() => void load()}>重新尝试</button>}</div>}
      {result && <>
        <p className="ai-summary">{result.content.summary}</p>
        <div className="ai-meta"><span>{result.cached ? '已缓存 · 本次未重新生成' : '本次新生成 · 已保存缓存'}</span><button type="button" onClick={() => setExpandAll(!expandAll)}>{expandAll ? '折叠章节' : '展开全部'}</button></div>
        {result.content.sections.map((section, index) => <details key={`${section.title}-${index}`} open={expandAll || index === 0}>
          <summary>{section.title}</summary><p>{section.text}</p>
        </details>)}
        <small className="ai-disclaimer">{result.model === 'glm-4.6v-flash' ? 'GLM-4.6V-Flash' : 'GLM-4.7-Flash'} 生成，内容可能有误。每天可生成30个新讲解，已缓存的讲解可重复查看。</small>
      </>}
    </div>}
  </section>;
}
