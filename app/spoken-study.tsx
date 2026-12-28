import type { WordEntry } from './words';
import studies from '../data/spoken-study.json';

type Example = { en: string; zh: string };
type SpokenStudy = {
  ipa?: string;
  frequency: string;
  context?: string;
  uses: { sense: string; note: string; examples: Example[] }[];
  alternatives: (Example & { phrase: string; when: string })[];
};

const entries: Readonly<Record<string, SpokenStudy>> = studies;

export function getSpokenStudy(word: string): SpokenStudy | undefined {
  return Object.hasOwn(entries, word) ? entries[word] : undefined;
}

function BilingualExample({ example }: { example: Example }) {
  return <div className="study-example"><span lang="en">{example.en}</span><span>{example.zh}</span></div>;
}

export function SpokenStudyCard({ entry, study }: { entry: WordEntry; study: SpokenStudy }) {
  return <section className="spoken-study" id="spoken-study" tabIndex={-1} aria-label={`${entry.word} 口语解释`}>
    <h3><span lang="en">{entry.word}</span> <small>{study.ipa ?? entry.ipa}</small></h3>
    <p><strong>口语频率：{study.frequency}。</strong>{study.context && <> {study.context}</>}</p>
    <h4>口语里怎么用</h4>
    <ol className="study-uses">
      {study.uses.map((use) => <li key={use.sense}>
        <p><strong>{use.sense}</strong> {use.note}</p>
        <ol>{use.examples.map((example) => <li key={example.en}><BilingualExample example={example} /></li>)}</ol>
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
