'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { cloudClient } from './cloud-client';

type Pending = Record<string, { saved: boolean; revision: string }>;
export function cleanWords(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100000) throw new Error('备份格式不正确');
  if (value.some((word) => typeof word !== 'string' || !/^[a-z][a-z'-]{0,99}$/i.test(word))) throw new Error('备份含有无效单词');
  return [...new Set(value.map((word: string) => word.toLowerCase()))];
}
function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; }
}
function write(key: string, value: unknown) { localStorage.setItem(key, JSON.stringify(value)); }

export function useFavorites() {
  const [saved, setSaved] = useState<string[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('正在读取收藏…');
  const active = useRef<string | null>(null);
  const current = useRef<string[]>([]);
  const busy = useRef(false);
  const initialized = useRef(false);

  const persist = useCallback((words: string[]) => {
    current.current = words;
    setSaved(words);
    try {
      write(active.current ? `lexiflow-account-${active.current}` : 'lexiflow-guest-saved', words);
      write('lexiflow-saved', words); // Preserve the legacy format and stable word IDs.
    } catch { setStatus('本机存储不可用，请导出收藏备份'); }
  }, []);

  const sync = useCallback(async () => {
    const uid = active.current;
    if (!uid || busy.current) return;
    busy.current = true;
    setStatus('正在同步收藏…');
    const client = cloudClient();
    try {
      const migrationKey = `lexiflow-migrated-${uid}`;
      if (!read(migrationKey, false)) {
        // Existing cloud rows (including removals) take precedence over old local copies.
        const words = current.current;
        for (let i = 0; i < words.length; i += 300) {
          const { error } = await client.from('lexiflow_favorites').upsert(
            words.slice(i, i + 300).map((word) => ({ user_id: uid, word, saved: true })),
            { onConflict: 'user_id,word', ignoreDuplicates: true },
          );
          if (error) throw error;
        }
        write(migrationKey, true);
      }
      const pendingKey = `lexiflow-pending-${uid}`;
      const pending = read<Pending>(pendingKey, {});
      const entries = Object.entries(pending);
      for (let i = 0; i < entries.length; i += 300) {
        const batch = entries.slice(i, i + 300);
        const { error } = await client.from('lexiflow_favorites').upsert(
          batch.map(([word, item]) => ({ user_id: uid, word, saved: item.saved })),
          { onConflict: 'user_id,word' },
        );
        if (error) throw error;
        const latest = read<Pending>(pendingKey, {});
        for (const [word, item] of batch) if (latest[word]?.revision === item.revision) delete latest[word];
        write(pendingKey, latest);
      }
      const cloud: string[] = [];
      // Paginate every row, including tombstones, rather than truncating at the API limit.
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from('lexiflow_favorites').select('word,saved')
          .eq('user_id', uid).order('word').range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) if (row.saved) cloud.push(row.word);
        if (!data || data.length < 500) break;
      }
      if (active.current !== uid) return;
      const remaining = read<Pending>(pendingKey, {});
      const merged = new Set(cloud);
      for (const [word, item] of Object.entries(remaining)) {
        if (item.saved) merged.add(word); else merged.delete(word);
      }
      persist([...merged]);
      setStatus(Object.keys(remaining).length ? '有收藏等待同步' : `已同步云端 · ${merged.size} 个收藏`);
    } catch (error) {
      if (active.current !== uid) return;
      const message = String((error as { message?: string }).message ?? error);
      setStatus(/lexiflow_favorites|schema cache|permission denied/i.test(message)
        ? '云端收藏表尚未配置，请先完成后台设置；本机收藏仍保留'
        : '暂未同步成功，本机收藏仍保留；联网后自动重试');
    } finally { busy.current = false; }
  }, [persist]);

  useEffect(() => {
    let alive = true;
    if (!initialized.current) {
      initialized.current = true;
      if (localStorage.getItem('lexiflow-guest-saved') === null) {
        write('lexiflow-guest-saved', read('lexiflow-saved', []));
      }
      persist(read('lexiflow-guest-saved', []));
    }
    const { data } = cloudClient().auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      const next = session?.user ?? null;
      const uid = next?.id ?? null;
      if (active.current !== uid) {
        active.current = uid;
        let words = read<string[]>(uid ? `lexiflow-account-${uid}` : 'lexiflow-guest-saved', []);
        if (uid && !read(`lexiflow-migrated-${uid}`, false)) {
          const claimed = read<string | null>('lexiflow-guest-claimed', null);
          if (!claimed || claimed === uid) {
            words = [...new Set([...words, ...read<string[]>('lexiflow-guest-saved', [])])];
            write('lexiflow-guest-claimed', uid);
          }
        }
        persist(words);
      }
      setUser(next);
      setReady(true);
      if (!uid) setStatus('仅保存在本机 · 登录后可同步');
      // Never await other auth/API methods inside the auth callback.
      else window.setTimeout(() => void sync(), 0);
    });
    const retry = () => { if (document.visibilityState === 'visible') void sync(); };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    const timer = window.setInterval(() => void sync(), 30000);
    return () => { alive = false; data.subscription.unsubscribe(); window.clearInterval(timer); window.removeEventListener('online', retry); document.removeEventListener('visibilitychange', retry); };
    // The auth subscription is installed once; account identity is kept in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persist, sync]);

  const change = useCallback((changes: Record<string, boolean>) => {
    const words = new Set(current.current);
    for (const [word, add] of Object.entries(changes)) if (add) words.add(word); else words.delete(word);
    try {
      if (active.current) {
        const key = `lexiflow-pending-${active.current}`;
        const pending = read<Pending>(key, {});
        for (const [word, add] of Object.entries(changes)) pending[word] = { saved: add, revision: crypto.randomUUID() };
        write(key, pending);
      }
      persist([...words]);
      if (active.current) void sync();
    } catch { setStatus('收藏未能保存，请先导出备份并检查浏览器存储'); }
  }, [persist, sync]);
  const toggle = (word: string) => { if (ready) change({ [word]: !current.current.includes(word) }); };
  const merge = (words: string[]) => { if (ready) change(Object.fromEntries(cleanWords(words).map((word) => [word, true]))); };
  return { saved, user, ready, status, sync, toggle, merge };
}
