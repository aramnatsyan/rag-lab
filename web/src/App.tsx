import { useEffect, useRef, useState } from 'react';
import './App.css';

interface Source { id: number; source?: string; page: number; score: number; text: string }
interface Step { name: string; ms: number; detail: string }
interface Debug {
  sql: string; topK: number; minScore: number; dims: number; vectorPreview: number[];
  embedModel: string; chatModel: string; contextChars: number; systemPrompt: string;
  candidates: { page: number; score: number }[];
}
interface Book { file: string; chunks: number }
interface Answer { answer: string; sources: Source[]; steps: Step[]; debug?: Debug }
interface Status {
  stored: { chunks: number; pages: number };
  ingest: { running: boolean; source: string; total: number; done: number; startedAt: number; finishedAt: number; error?: string };
}
interface Stats {
  perPage: { page: number; n: number; chars: number }[];
  chunks: number; avg_chars: number; size: string; dims: number; index: string;
}

const API = '/api';
const EXAMPLES = ['How does a rate limiter work?', 'Что такое консистентное хеширование?', 'How do you design a URL shortener?', 'Как работает кэширование?', 'Ո՞վ է համարվում ճանապարհային երթևեկության մասնակից'];

const STACK: [string, string, string][] = [
  ['Database', 'PostgreSQL 16 + pgvector', 'vector(1024) column, HNSW index, cosine distance (<=>)'],
  ['Embeddings', 'bge-m3 via Ollama', '~568M parameters, 1024 dimensions, multilingual (RU and EN)'],
  ['Answer model', 'qwen2.5:3b via Ollama', '3B parameters, 4-bit quantised, runs on CPU, temperature 0.1'],
  ['API', 'NestJS 12, TypeScript', 'POST /ingest, POST /ask, GET /status, GET /stats, GET /books'],
  ['Web', 'React + Vite', 'plain SVG charts, no chart library'],
  ['Runtime', 'Docker Compose', 'db, ollama, api, web: everything stays on this computer'],
];
const INGEST_STEPS = ['Read the PDF text, page by page (unpdf)', 'Chunk: windows of 180 words, 40 words of overlap', 'Embed each chunk with bge-m3 (batch of 16)', 'INSERT text, page and vector into PostgreSQL'];
const ASK_STEPS = ['Embed the question with the same model', 'pgvector returns the 4 nearest chunks (cosine)', 'Drop chunks below the similarity threshold (0.45)', 'Build the prompt: strict rules + numbered excerpts', 'qwen2.5:3b answers from the excerpts only and cites numbers'];

function ChunkMap({ stats, highlight }: { stats: Stats | null; highlight: number[] }) {
  if (!stats || stats.perPage.length === 0) return <p className="hint">No data yet.</p>;
  const maxPage = Math.max(...stats.perPage.map((p) => p.page));
  const maxN = Math.max(...stats.perPage.map((p) => p.n));
  const w = 600 / maxPage;
  const hl = new Set(highlight);
  return (
    <svg viewBox="0 0 600 90" width="100%" role="img" aria-label="Chunks per page">
      {stats.perPage.map((p) => (
        <rect key={p.page} x={(p.page - 1) * w} y={70 - (p.n / maxN) * 60} width={Math.max(0.8, w - 0.3)} height={(p.n / maxN) * 60}
          className={hl.has(p.page) ? 'hl' : 'bar1'}><title>{`page ${p.page}: ${p.n} chunks`}</title></rect>
      ))}
      <line x1="0" y1="70.5" x2="600" y2="70.5" className="axis" />
      <text x="0" y="86" className="axtext">page 1</text>
      <text x="600" y="86" textAnchor="end" className="axtext">page {maxPage}</text>
    </svg>
  );
}

function History({ points }: { points: { t: number; n: number }[] }) {
  if (points.length < 2) return <p className="hint">The line appears while a book is being embedded.</p>;
  const t0 = points[0].t, t1 = points[points.length - 1].t || 1;
  const nMax = Math.max(...points.map((p) => p.n), 1);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${((p.t - t0) / Math.max(1, t1 - t0)) * 580 + 10},${70 - (p.n / nMax) * 60}`).join(' ');
  return (
    <svg viewBox="0 0 600 90" width="100%" role="img" aria-label="Chunks stored over time">
      <path d={d} className="line" fill="none" />
      <line x1="10" y1="70.5" x2="590" y2="70.5" className="axis" />
      <text x="10" y="86" className="axtext">chunks stored over time</text>
      <text x="590" y="86" textAnchor="end" className="axtext">{nMax}</text>
    </svg>
  );
}

function Similarity({ debug }: { debug: Debug }) {
  const x = (v: number) => 70 + v * 440;
  return (
    <svg viewBox={`0 0 600 ${debug.candidates.length * 26 + 30}`} width="100%" role="img" aria-label="Similarity of retrieved chunks">
      {debug.candidates.map((c, i) => (
        <g key={i}>
          <text x="0" y={i * 26 + 18} className="axtext">page {c.page}</text>
          <rect x="70" y={i * 26 + 6} width={Math.max(2, c.score * 440)} height="16" rx="3" className={c.score >= debug.minScore ? 'bar2' : 'bar3'} />
          <text x={x(c.score) + 6} y={i * 26 + 18} className="axtext">{c.score.toFixed(3)}</text>
        </g>
      ))}
      <line x1={x(debug.minScore)} y1="0" x2={x(debug.minScore)} y2={debug.candidates.length * 26 + 6} className="thr" />
      <text x={x(debug.minScore)} y={debug.candidates.length * 26 + 22} textAnchor="middle" className="axtext">threshold {debug.minScore}</text>
    </svg>
  );
}

export default function App() {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ msg: string; at: number; pct: number }[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [history, setHistory] = useState<{ t: number; n: number }[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBook, setSelectedBook] = useState('');
  const lastRun = useRef(false);

  async function loadBooks() {
    try {
      const r = await fetch(`${API}/books`);
      if (r.ok) setBooks((await r.json()) as Book[]);
    } catch { /* API not ready */ }
  }

  async function startIngest(file: string) {
    setError('');
    const r = await fetch(`${API}/ingest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file }) });
    if (!r.ok) setError(r.status === 409 ? 'An ingest is already running' : `Ingest failed (${r.status})`);
    setHistory([]);
  }

  async function loadStats(book = selectedBook) {
    try {
      const r = await fetch(`${API}/stats${book ? `?book=${encodeURIComponent(book)}` : ''}`);
      if (r.ok) setStats((await r.json()) as Stats);
    } catch { /* API not ready */ }
  }

  useEffect(() => {
    let alive = true;
    loadBooks();
    loadStats();
    async function load() {
      try {
        const r = await fetch(`${API}/status`);
        if (!r.ok || !alive) return;
        const s = (await r.json()) as Status;
        setStatus(s);
        if (s.ingest.running) setHistory((h) => [...h, { t: Date.now(), n: s.stored.chunks }].slice(-120));
        if (lastRun.current && !s.ingest.running) { loadStats(); loadBooks(); }
        lastRun.current = s.ingest.running;
      } catch { /* API not ready */ }
    }
    load();
    const timer = setInterval(load, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  useEffect(() => { loadStats(selectedBook); }, [selectedBook]); // eslint-disable-line react-hooks/exhaustive-deps

  async function ask(text?: string) {
    const q = (text ?? question).trim();
    if (!q) { setError('Type a question first'); return; }
    setQuestion(q); setError(''); setLoading(true); setResult(null); setProgress([]); setElapsed(0);
    const t0 = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
    try {
      const res = await fetch(`${API}/ask-stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, book: selectedBook || undefined }) });
      if (!res.ok || !res.body) throw new Error(`API error ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines.filter(Boolean)) {
          const m = JSON.parse(line);
          if (m.type === 'progress') setProgress((p) => [...p, { msg: m.msg, at: Date.now() - t0, pct: m.pct }]);
          else if (m.type === 'result') setResult(m.result as Answer);
          else if (m.type === 'error') throw new Error(m.msg);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally { clearInterval(timer); setLoading(false); }
  }

  const total = result ? Math.max(1, result.steps.reduce((a, s) => a + s.ms, 0)) : 1;
  const running = status?.ingest.running ?? false;
  const pct = status && status.ingest.total > 0 ? Math.round((status.ingest.done / status.ingest.total) * 100) : 0;

  return (
    <main className="app">
      <header className="header">
        <div className="logo">RAG</div>
        <div><h1>Ask the book</h1><p className="sub">A local retrieval-augmented generation lab over a PDF. Ask in English, Russian or Armenian.</p></div>
        <span className="badge">Local, no API keys</span>
      </header>

      <section className="card searchcard">
        <div className="row">
          <select className="bookSel" value={selectedBook} onChange={(e) => setSelectedBook(e.target.value)} title="Which book to search">
            <option value="">All books</option>
            {books.filter((b) => b.chunks > 0).map((b) => <option key={b.file} value={b.file}>{b.file}</option>)}
          </select>
          <input value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask()} placeholder="Ask a question about the book..." />
          <button onClick={() => ask()} disabled={loading}>{loading ? 'Working...' : 'Ask'}</button>
        </div>
        <div className="examples">{EXAMPLES.map((e) => <button key={e} className="ex" onClick={() => ask(e)} disabled={loading}>{e}</button>)}</div>
        {loading && (() => {
          const last = progress[progress.length - 1];
          const pct = last?.pct ?? 0;
          return (
            <div className="progress">
              <div className="pbar"><div className="pfill" style={{ width: `${pct}%` }} /></div>
              <div className="pline"><b>{pct}% of 100%</b> <span className="pt">{elapsed}s</span></div>
              {progress.filter((p, i) => i === progress.length - 1 || !p.msg.startsWith('Writing')).map((p, i, arr) => <div key={i} className={i === arr.length - 1 ? 'pstep now' : 'pstep'}>{i === arr.length - 1 ? '⏳' : '✓'} {p.msg} <span className="pt">{(p.at / 1000).toFixed(1)}s</span></div>)}
              {!last && <div className="pstep now">⏳ Starting...</div>}
              <div className="hint">The bar is an estimate: it moves with the tokens the model writes. Generation runs on the CPU.</div>
            </div>
          );
        })()}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="kpis">
        <div className="kpi"><b>{status?.stored.chunks ?? '-'}</b><span>chunks stored</span></div>
        <div className="kpi"><b>{status?.stored.pages ?? '-'}</b><span>last page reached</span></div>
        <div className="kpi"><b>{stats?.avg_chars ?? '-'}</b><span>avg chars per chunk</span></div>
        <div className="kpi"><b>{stats?.size ?? '-'}</b><span>table size</span></div>
        <div className="kpi"><b>{stats?.dims ?? 1024}</b><span>vector dimensions</span></div>
        <div className="kpi"><b><span className={running ? 'dot run' : 'dot'} />{running ? `${pct}%` : 'Idle'}</b><span>ingest status</span></div>
      </section>

      <div className="grid">
        <div className="mainCol">
          {!result && !loading && <section className="card"><h2>Answer</h2><p className="hint">Ask a question or click an example. The answer, the pipeline timings, the similarity scores and the sources appear here.</p></section>}

          {result && (
            <>
              <section className="card"><h2>Answer</h2><p className="answer">{result.answer}</p></section>

              <section className="card">
                <h2>Pipeline ({result.steps.reduce((a, s) => a + s.ms, 0)} ms)</h2>
                <div className="stacked">{result.steps.map((s, i) => <div key={s.name} className={`seg s${i}`} style={{ width: `${Math.max(1, (s.ms / total) * 100)}%` }} title={`${s.name}: ${s.ms} ms`} />)}</div>
                {result.steps.map((s, i) => (
                  <div className="pstep" key={s.name}>
                    <div className="pline"><span><i className={`sw s${i}`} />{s.name}</span><span className="ms">{s.ms} ms · {Math.round((s.ms / total) * 100)}%</span></div>
                    <span className="hint">{s.detail}</span>
                  </div>
                ))}
              </section>

              {result.debug && (
                <section className="card">
                  <h2>Retrieval: similarity of the nearest chunks (cosine)</h2>
                  <Similarity debug={result.debug} />
                  <p className="hint">Bars at or above the threshold go to the model. A higher similarity means the chunk is closer in meaning to the question.</p>
                </section>
              )}

              <section className="card">
                <h2>Sources ({result.sources.length})</h2>
                {result.sources.length === 0 && <p className="hint">Nothing relevant was retrieved.</p>}
                <p className="hint">The numbers [1], [2]... in the answer point to these excerpts. Page numbers are PDF pages.</p>
                {result.sources.map((s, i) => (
                  <div className="src" key={s.id}>
                    <div className="srchead">
                      <span className="num">[{i + 1}]</span>
                      <b>page {s.page}</b>
                      <span className="pill">similarity {s.score.toFixed(3)}</span>
                      {s.source && <a href={`${API}/pdf/${encodeURIComponent(s.source)}#page=${s.page}`} target="_blank" rel="noreferrer">Open page {s.page} in the PDF</a>}
                    </div>
                    <p className="srctext">{s.text}</p>
                  </div>
                ))}
              </section>

              {result.debug && (
                <section className="card">
                  <h2>Under the hood</h2>
                  <div className="tech">
                    <div><span>Embedding model</span><b>{result.debug.embedModel}</b></div>
                    <div><span>Answer model</span><b>{result.debug.chatModel}</b></div>
                    <div><span>Top k / threshold</span><b>{result.debug.topK} / {result.debug.minScore}</b></div>
                    <div><span>Prompt context</span><b>{result.debug.contextChars} chars</b></div>
                  </div>
                  <h3>Query vector (first 10 of {result.debug.dims} numbers)</h3>
                  <p className="mono">[{result.debug.vectorPreview.join(', ')}, ...]</p>
                  <h3>SQL</h3>
                  <pre>{result.debug.sql}</pre>
                  <h3>System prompt</h3>
                  <pre>{result.debug.systemPrompt}</pre>
                </section>
              )}
            </>
          )}
        </div>

        <aside className="side">
          <section className="card">
            <h2>Library</h2>
            {books.length === 0 && <p className="hint">No PDF found in the books folder.</p>}
            {books.map((b) => (
              <div className="book" key={b.file}>
                <div className="bname"><b title={b.file}>{b.file}</b><span className="hint">{b.chunks > 0 ? `${b.chunks} chunks stored` : 'not ingested yet'}</span></div>
                <button className="mini" onClick={() => startIngest(b.file)} disabled={running}>{b.chunks > 0 ? 'Re-ingest' : 'Ingest'}</button>
              </div>
            ))}
            {status?.ingest.error && <p className="error">{status.ingest.error}</p>}
            <p className="hint">To add a book: copy a PDF into the <code>books/</code> folder, then <a href="#refresh" onClick={(e) => { e.preventDefault(); loadBooks(); }}>refresh the list</a> and press Ingest. Search one book or all of them with the selector.</p>
          </section>

          <section className="card">
            <h2>Where the chunks are in the book</h2>
            <ChunkMap stats={stats} highlight={result?.sources.map((s) => s.page) ?? []} />
            <p className="hint">One bar per page, height = chunks on that page. {result ? 'Highlighted pages are the sources of the last answer.' : 'Highlighted pages will show the sources of an answer.'}</p>
          </section>

          <section className="card">
            <h2>Ingest process</h2>
            {running && <><div className="bar"><div className="fill" style={{ width: `${pct}%` }} /></div><p className="hint">{status?.ingest.source}: {status?.ingest.done} of {status?.ingest.total} chunks ({pct}%)</p></>}
            <History points={history} />
            {!running && status && <p className="hint">Idle. {status.stored.chunks} chunks stored, index: {stats?.index ?? 'HNSW'}.</p>}
          </section>

          <section className="card">
            <h2>What we use</h2>
            {STACK.map(([k, t, d]) => <div className="chip" key={k}><div className="k">{k}</div><div className="t">{t}</div><div className="d">{d}</div></div>)}
          </section>

          <section className="card">
            <h2>Ingest (once)</h2>
            <ol className="steps">{INGEST_STEPS.map((t) => <li key={t}>{t}</li>)}</ol>
            <h2 className="gap">Ask (every question)</h2>
            <ol className="steps">{ASK_STEPS.map((t) => <li key={t}>{t}</li>)}</ol>
          </section>

          <p className="hint">Personal R&amp;D for learning, not production. The book is not in the repository.</p>
        </aside>
      </div>
    </main>
  );
}
