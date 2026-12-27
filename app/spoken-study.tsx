'use client';

import { useEffect, useRef, useState } from 'react';
import { cloudClient, CLOUD_URL, CLOUD_PUBLIC_KEY } from './cloud-client';
import type { WordEntry } from './words';

type Example = { en: string; zh: string };
type SpokenStudy = {
  frequency: string;
  context: string;
  uses: { sense: string; note: string; examples: Example[] }[];
  alternatives: (Example & { phrase: string; when: string })[];
};

const version = 'spoken-study-v1';
const cache = new Map<string, SpokenStudy>();
const inFlight = new Map<string, Promise<SpokenStudy>>();
const enact: SpokenStudy = {
  frequency: '日常聊天中偏低',
  context: '新闻报道和法律、政策讨论里比较常见。日常聊立法机构通过法律时，pass a law 更自然。',
  uses: [
    { sense: '正式制定或颁布法律', note: '常搭配 enact a law。说法律开始生效，用 take effect。', examples: [
      { en: 'The city enacted a new law to protect renters.', zh: '市里颁布了一项保护租客的新法律。' },
      { en: 'They enacted the law last year, but it only took effect this month.', zh: '他们去年就颁布了这项法律，但这个月才生效。' },
    ] },
    { sense: '把某个场景演出来', note: '可用于戏剧或课堂。日常聊天里更常说 act out。', examples: [
      { en: 'In drama class, we had to enact a scene from a play.', zh: '在戏剧课上，我们得把剧中的一幕演出来。' },
    ] },
  ],
  alternatives: [
    { phrase: 'pass a law', when: '聊立法机构通过法律时。', en: 'Did they finally pass that law?', zh: '他们终于通过那项法律了吗？' },
    { phrase: 'act out', when: '把故事、场景或对话演出来时。', en: 'Let’s act out the conversation instead of just reading it.', zh: '咱们把这段对话演出来吧，别光读。' },
  ],
};

function isStudy(value: unknown): value is SpokenStudy {
  const entry = value as SpokenStudy | null;
  return typeof entry?.frequency === 'string' && typeof entry.context === 'string'
    && Array.isArray(entry.uses) && entry.uses.length > 0 && Array.isArray(entry.alternatives);
}

function readStudy(word: string): SpokenStudy | null {
  if (word === 'enact') return enact;
  if (cache.has(word)) return cache.get(word)!;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`lexiflow-${version}-${word}`) ?? 'null');
    if (isStudy(value)) { cache.set(word, value); return value; }
  } catch { /* Cloud cache can still be used. */ }
  return null;
}

class StudyError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function fetchStudy(entry: WordEntry, lookupOnly: boolean): Promise<SpokenStudy | null> {
  const local = readStudy(entry.word);
  if (local) return local;
  if (!entry.rank) throw new StudyError('词库还在载入，稍后再试。', 400);
  const { data } = await cloudClient().auth.getSession();
  if (!data.session) throw new StudyError('请先登录词流账号。', 401);
  const response = await fetch(`${CLOUD_URL}/functions/v1/word-explain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CLOUD_PUBLIC_KEY, Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify({ word: entry.word, rank: entry.rank, format: 'spoken', lookupOnly }),
    signal: AbortSignal.timeout(105000),
  });
  const payload = await response.json().catch(() => null) as { version?: string; content?: unknown; error?: string } | null;
  if (!response.ok) throw new StudyError(payload?.error || '口语解释暂时无法载入。', response.status);
  if (payload?.version === version && lookupOnly && payload.content === null) return null;
  if (payload?.version !== version || !isStudy(payload.content)) throw new StudyError('口语解释未完整生成，请重试。', 503);
  cache.set(entry.word, payload.content);
  try { localStorage.setItem(`lexiflow-${version}-${entry.word}`, JSON.stringify(payload.content)); } catch { /* Cloud cache remains available. */ }
  window.dispatchEvent(new CustomEvent('lexiflow-spoken-ready', { detail: entry.word }));
  return payload.content;
}

function generateStudy(entry: WordEntry): Promise<SpokenStudy> {
  const running = inFlight.get(entry.word);
  if (running) return running;
  const request = fetchStudy(entry, false).then((study) => {
    if (!study) throw new StudyError('暂未生成口语解释。', 503);
    return study;
  }).finally(() => inFlight.delete(entry.word));
  inFlight.set(entry.word, request);
  return request;
}

function openAccount() {
  const panel = document.getElementById('account-panel') as HTMLDetailsElement | null;
  if (panel) { panel.open = true; panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

function BilingualExample({ example }: { example: Example }) {
  return <div className="study-example"><span lang="en">{example.en}</span><span>{example.zh}</span></div>;
}

export function SpokenStudyCard({ entry, signedIn }: { entry: WordEntry; signedIn: boolean }) {
  const [study, setStudy] = useState<SpokenStudy | null>(entry.word === 'enact' ? enact : null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    setStudy(readStudy(entry.word));
    const update = (event: Event) => {
      if ((event as CustomEvent<string>).detail === entry.word) setStudy(readStudy(entry.word));
    };
    window.addEventListener('lexiflow-spoken-ready', update);
    if (signedIn && entry.rank && !readStudy(entry.word)) {
      void fetchStudy(entry, true).then((result) => { if (active && result) setStudy(result); }).catch(() => {});
    }
    return () => { active = false; window.removeEventListener('lexiflow-spoken-ready', update); };
  }, [entry, signedIn]);

  async function generate() {
    if (!signedIn) { openAccount(); return; }
    setLoading(true);
    setMessage('');
    try { setStudy(await generateStudy(entry)); }
    catch (error) { setMessage(error instanceof Error ? error.message : '生成失败，请稍后重试。'); }
    finally { setLoading(false); }
  }

  return <section className="spoken-study" aria-label={`${entry.word} 口语解释`} onTouchStart={(event) => event.stopPropagation()} onTouchEnd={(event) => event.stopPropagation()}>
    <h3>{study ? <><span lang="en">{entry.word}</span> <small>{entry.word === 'enact' ? '/ɪˈnækt/' : entry.ipa}</small></> : '口语解释'}</h3>
    {!study ? <>
      <p>{entry.frequency?.text || entry.note || entry.meaning}</p>
      <button type="button" onClick={() => void generate()} disabled={loading || (signedIn && !entry.rank)}>{loading ? '正在生成口语解释…' : signedIn ? '生成口语解释' : '登录后生成口语解释'}</button>
      {message && <p role="status">{message}</p>}
    </> : <>
      <p><strong>口语频率：{study.frequency}。</strong> {study.context}</p>
      <h4>口语里怎么用</h4>
      <ol className="study-uses">{study.uses.map((use, index) => <li key={index}>
        <p><strong>{use.sense}</strong> {use.note}</p>
        <ol>{use.examples.map((example, number) => <li key={number}><BilingualExample example={example} /></li>)}</ol>
      </li>)}</ol>
      <h4>更常用的替换</h4>
      {study.alternatives.length ? <table className="study-alternatives">
        <thead><tr><th scope="col">说法</th><th scope="col">什么时候用</th><th scope="col">例句</th></tr></thead>
        <tbody>{study.alternatives.map((row, index) => <tr key={index}>
          <th scope="row" lang="en">{row.phrase}</th>
          <td>{row.when}</td><td><BilingualExample example={row} /></td>
        </tr>)}</tbody>
      </table> : <p>这个词在上述场景里可直接使用。</p>}
    </>}
  </section>;
}

export function SavedSpokenBatch({ entries, savedCount, ready, accountId }: {
  entries: WordEntry[]; savedCount: number; ready: boolean; accountId: string | null;
}) {
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('');
  const [finished, setFinished] = useState(false);
  const stopped = useRef(false);
  useEffect(() => () => { stopped.current = true; }, []);

  async function run() {
    if (!accountId) { openAccount(); return; }
    let done = 0;
    let failed = 0;
    stopped.current = false;
    setRunning(true);
    try {
      for (const entry of entries) {
        if (stopped.current) break;
        if (readStudy(entry.word)) { done++; continue; }
        setStatus(`已补齐 ${done} / ${savedCount}，正在处理 ${entry.word}…`);
        try { await generateStudy(entry); done++; }
        catch (error) {
          if (error instanceof StudyError && [401, 429, 503].includes(error.status)) throw error;
          failed++;
        }
      }
      setFinished(done === savedCount);
      setStatus(done === savedCount ? `已补齐全部 ${done} 个收藏词。`
        : `已补齐 ${done} / ${savedCount}。${failed ? ` 有 ${failed} 个词暂未生成，` : ''}可继续补齐。`);
    } catch (error) {
      setStatus(`已补齐 ${done} / ${savedCount}。${error instanceof Error ? error.message : '暂时无法继续生成。'} 已完成的词会保留。`);
    } finally { setRunning(false); }
  }

  if (!savedCount) return null;
  return <section className="spoken-study study-batch" aria-label="批量补齐收藏口语解释">
    <div><strong>收藏词口语解释</strong><p>按收藏逐个生成。请保持页面打开，暂停后可以继续。</p></div>
    <div className="study-batch-actions">
      {running ? <button type="button" onClick={() => { stopped.current = true; setStatus('当前单词完成后暂停。'); }}>暂停</button>
        : <button type="button" disabled={!ready || !entries.length || finished} onClick={() => void run()}>{finished ? '已补齐收藏' : status ? '继续补齐收藏' : '批量补齐收藏'}</button>}
    </div>
    {status && <p role="status">{status}</p>}
    {ready && entries.length < savedCount && <p role="status">有 {savedCount - entries.length} 个收藏未在当前词库中载入。</p>}
  </section>;
}
