'use client';

import { useRef, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { cloudClient } from './cloud-client';
import { cleanWords } from './use-favorites';

type Props = { user: User | null; ready: boolean; status: string; saved: string[]; sync: () => Promise<void>; merge: (words: string[]) => void };
export default function AccountPanel({ user, ready, status, saved, sync, merge }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const file = useRef<HTMLInputElement>(null);

  async function authenticate(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage('');
    try {
      const auth = cloudClient().auth;
      const credentials = { email: email.trim(), password };
      const result = mode === 'login' ? await auth.signInWithPassword(credentials)
        : await auth.signUp({ ...credentials, options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}` } });
      if (result.error) throw result.error;
      setPassword('');
      setMessage(mode === 'signup' && !result.data.session ? '注册请求已提交，请到邮箱确认后回来登录。' : '登录成功，正在合并并同步收藏。');
    } catch (error) {
      const text = (error as Error).message;
      setMessage(/invalid login credentials/i.test(text) ? '邮箱或密码不正确，请检查；没有账号请先注册。'
        : /email not confirmed/i.test(text) ? '请先到邮箱点击确认链接。'
        : /rate limit/i.test(text) ? '请求过于频繁，请稍后重试。'
        : /fetch|network/i.test(text) ? '暂时连接不到登录服务，请检查网络后重试。'
        : `操作未完成：${text}`);
    } finally { setBusy(false); }
  }
  function exportBackup() {
    const payload = { format: 'lexiflow-favorites', version: 1, exportedAt: new Date().toISOString(), words: saved };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `lexiflow-favorites-${new Date().toISOString().slice(0, 10)}.json`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(`已生成 ${saved.length} 个收藏的备份，请保存下载的文件。`);
  }
  return <details className="account-panel" id="account-panel">
    <summary><strong>账号与收藏备份</strong><span role="status">{status}</span></summary>
    <div className="account-content">
      <p>登录同一个账号，可在手机和电脑间同步收藏。首次登录会合并本机已有收藏。</p>
      {user ? <div className="account-controls">
        <span>已登录：{user.email}</span>
        <button type="button" onClick={() => void sync()}>立即同步</button>
        <button type="button" onClick={async () => {
          await sync();
          const { error } = await cloudClient().auth.signOut({ scope: 'local' });
          setMessage(error ? '退出未完成，请重试。' : '已退出；账号收藏仍保存在云端或本机待同步队列中。');
        }}>退出登录</button>
      </div> : <form onSubmit={authenticate} className="account-form">
        <label>邮箱<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label>密码<input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={mode === 'signup' ? 10 : 1} placeholder={mode === 'signup' ? '至少10位' : '输入账号密码'} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        <button disabled={busy || !ready} type="submit">{busy ? '处理中…' : mode === 'login' ? '登录并同步' : '注册账号'}</button>
        <button type="button" disabled={busy} onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setMessage(''); }}>{mode === 'login' ? '没有账号？注册' : '已有账号？登录'}</button>
      </form>}
      <div className="account-controls">
        <button type="button" disabled={!ready} onClick={exportBackup}>导出收藏备份（{saved.length}）</button>
        <button type="button" disabled={!ready} onClick={() => file.current?.click()}>导入并合并备份</button>
        <input hidden ref={file} type="file" accept=".json,application/json" onChange={async (event) => {
          const selected = event.target.files?.[0];
          if (!selected) return;
          try {
            if (selected.size > 5000000) throw new Error('备份文件过大');
            const payload = JSON.parse(await selected.text());
            const words = cleanWords(Array.isArray(payload) ? payload : payload.words);
            merge(words); setMessage(`已合并 ${words.length} 个单词，原有收藏不会被覆盖。`);
          } catch { setMessage('导入失败，请选择词流导出的 JSON 收藏备份。'); }
          event.target.value = '';
        }} />
      </div>
      <p className="account-message" role="status">{message}</p>
      <small>看到“已同步云端”才表示上传成功。建议定期导出备份；离线操作会在重新连接后重试。</small>
    </div>
  </details>;
}
