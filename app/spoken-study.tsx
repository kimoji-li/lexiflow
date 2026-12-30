import { useEffect, useState } from 'react';
import type { WordEntry } from './words';
import studies from '../data/spoken-study.json';

type SentenceCredit = [id: number, author: string];
type Example = { en: string; zh: string; source?: {
  english?: SentenceCredit;
  chinese?: SentenceCredit;
  wordnet?: boolean;
  translated?: boolean;
} };
type Alternative = Example & { phrase: string; when: string };
type SpokenStudy = {
  ipa?: string;
  frequency: string;
  context?: string;
  uses: { sense: string; note: string; gloss?: string; examples: Example[] }[];
  alternatives: Alternative[];
};

const entries: Readonly<Record<string, SpokenStudy>> = studies;

function getSpokenStudy(word: string): SpokenStudy | undefined {
  return Object.hasOwn(entries, word) ? entries[word] : undefined;
}

type StudyIndex = Readonly<Record<string, SpokenStudy>>;

const rankStudyLoaders: Record<number, () => Promise<{ default: unknown }>> = {
  9: () => import('../data/spoken-study-09.json'),
  10: () => import('../data/spoken-study-10.json'),
  11: () => import('../data/spoken-study-11.json'),
  12: () => import('../data/spoken-study-12.json'),
  13: () => import('../data/spoken-study-13.json'),
  14: () => import('../data/spoken-study-14.json'),
};
const rankStudies = new Map<number, Promise<StudyIndex>>();

function loadRankStudies(group: number): Promise<StudyIndex> {
  let request = rankStudies.get(group);
  if (!request) {
    request = rankStudyLoaders[group]().then(({ default: data }) => data as StudyIndex)
      .catch((error: unknown) => {
        rankStudies.delete(group);
        throw error;
      });
    rankStudies.set(group, request);
  }
  return request;
}

type AlternativeIndex = Readonly<Record<string, { rows: Alternative[]; study?: SpokenStudy }>>;

let alternativeRequest: Promise<AlternativeIndex> | undefined;

function loadRankAlternatives() {
  alternativeRequest ??= import('../data/spoken-alternatives-9000-15000.json')
    .then(({ default: data }) => data as AlternativeIndex)
    .catch((error: unknown) => {
      alternativeRequest = undefined;
      throw error;
    });
  return alternativeRequest;
}

export function useSpokenStudy(entry: WordEntry | undefined) {
  const word = entry?.word;
  const rank = entry?.rank;
  const curated = word ? getSpokenStudy(word) : undefined;
  const rankGroup = rank ? Math.floor(rank / 1000) : 0;
  const inRankRange = rank !== undefined && rank >= 9000 && rank <= 15000;
  const group = !curated && inRankRange
    ? (rank === 12000 ? 11 : Math.min(14, rankGroup))
    : null;
  const [loaded, setLoaded] = useState<{ group: number; index: StudyIndex | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [alternatives, setAlternatives] = useState<AlternativeIndex | null>();

  useEffect(() => {
    if (group === null) return;
    let active = true;
    void loadRankStudies(group).then(
      (index) => { if (active) setLoaded({ group, index }); },
      () => { if (active) setLoaded({ group, index: null }); },
    );
    return () => { active = false; };
  }, [group, attempt]);

  useEffect(() => {
    if (!inRankRange || alternatives !== undefined) return;
    let active = true;
    void loadRankAlternatives().then(
      (data) => { if (active) setAlternatives(data); },
      () => { if (active) setAlternatives(null); },
    );
    return () => { active = false; };
  }, [inRankRange, alternatives, attempt]);

  const index = loaded && loaded.group === group ? loaded.index : undefined;
  const added = inRankRange && word && alternatives && Object.hasOwn(alternatives, word)
    ? alternatives[word]
    : undefined;
  const original = curated ?? (word && index && Object.hasOwn(index, word) ? index[word] : undefined) ?? added?.study;
  return {
    study: original && added ? { ...original, alternatives: [...original.alternatives, ...added.rows] } : original,
    loading: (group !== null && index === undefined) || (inRankRange && alternatives === undefined),
    failed: group !== null && index === null,
    retry: () => {
      setLoaded(null);
      if (alternatives === null) setAlternatives(undefined);
      setAttempt((value) => value + 1);
    },
  };
}

function SentenceSource({ source }: { source: NonNullable<Example['source']> }) {
  return <small className="study-source">
    {source.english && <a href={`https://tatoeba.org/en/sentences/show/${source.english[0]}`} target="_blank" rel="noreferrer">Tatoeba 英文 · {source.english[1]}</a>}
    {source.chinese && <a href={`https://tatoeba.org/en/sentences/show/${source.chinese[0]}`} target="_blank" rel="noreferrer">中文 · {source.chinese[1]}</a>}
    {source.english && <a href="https://creativecommons.org/licenses/by/2.0/fr/" target="_blank" rel="noreferrer">CC BY 2.0 FR</a>}
    {source.wordnet && <WordNetSource />}
    {source.translated && <a href="https://huggingface.co/Helsinki-NLP/opus-mt-en-zh" target="_blank" rel="noreferrer">中文由 OPUS-MT 预译</a>}
  </small>;
}

function WordNetSource() {
  return <a href="https://en-word.net/downloads" target="_blank" rel="noreferrer">Open English WordNet · CC BY 4.0</a>;
}

function BilingualExample({ example }: { example: Example }) {
  return <div className="study-example">
    <span lang="en">{example.en}</span><span>{example.zh}</span>
    {example.source && <SentenceSource source={example.source} />}
  </div>;
}

export function SpokenStudyCard({ entry, study }: { entry: WordEntry; study: SpokenStudy }) {
  return <section className="spoken-study" id="spoken-study" tabIndex={-1} aria-label={`${entry.word} 口语解释`}>
    <h3><span lang="en">{entry.word}</span> <small>{study.ipa ?? entry.ipa}</small></h3>
    <p><strong>口语频率：{study.frequency}。</strong>{study.context && <> {study.context}</>}</p>
    <h4>口语里怎么用</h4>
    <ol className="study-uses">
      {study.uses.map((use) => <li key={use.sense}>
        <p><strong>{use.sense}</strong> {use.note}</p>
        {use.gloss && <p><span lang="en">{use.gloss}</span> <small className="study-source"><WordNetSource /></small></p>}
        {use.examples.length > 0 && <ol>
          {use.examples.map((example) => <li key={example.en}><BilingualExample example={example} /></li>)}
        </ol>}
      </li>)}
    </ol>
    {study.alternatives.length > 0 && <>
      <h4>更常用的替换</h4>
      <table className="study-alternatives">
        <thead><tr><th scope="col">说法</th><th scope="col">什么时候用</th><th scope="col">例句</th></tr></thead>
        <tbody>{study.alternatives.map((row) => <tr key={row.phrase}>
          <th scope="row" lang="en">{row.phrase}</th>
          <td>{row.when}</td><td><BilingualExample example={row} /></td>
        </tr>)}</tbody>
      </table>
    </>}
  </section>;
}
