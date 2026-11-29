import { ConflictException, Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import { DbService } from './db.service.js';
import { OllamaService } from './ollama.service.js';
import { chunkPages } from './chunker.js';

const BOOKS_DIR = process.env.BOOKS_DIR ?? '/books';

export interface IngestState {
  running: boolean;
  source: string;
  total: number;
  done: number;
  startedAt: number;
  finishedAt: number;
  error: string;
}

@Injectable()
export class IngestService {
  readonly state: IngestState = { running: false, source: '', total: 0, done: 0, startedAt: 0, finishedAt: 0, error: '' };

  constructor(
    private readonly db: DbService,
    private readonly ollama: OllamaService,
  ) {}

  // starts an ingest in the background and returns at once; progress is in this.state
  start(file: string): IngestState {
    if (this.state.running) throw new ConflictException('An ingest is already running');
    const source = basename(file);
    Object.assign(this.state, { running: true, source, total: 0, done: 0, startedAt: Date.now(), finishedAt: 0, error: '' });
    this.ingest(source).catch((e: unknown) => {
      this.state.running = false;
      this.state.finishedAt = Date.now();
      this.state.error = e instanceof Error ? e.message : 'ingest failed';
    });
    return this.state;
  }

  async ingest(file: string): Promise<{ source: string; pages: number; chunks: number }> {
    const source = basename(file); // basename blocks path tricks like ../../etc/passwd
    const buf = await readFile(join(BOOKS_DIR, source));
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: false });
    const chunks = chunkPages(text);
    Object.assign(this.state, { running: true, source, total: chunks.length, done: 0, finishedAt: 0, error: '' });

    // re-ingesting the same book replaces its old rows
    await this.db.pool.query('DELETE FROM chunks WHERE source = $1', [source]);

    try {
    const batch = 16;
    for (let i = 0; i < chunks.length; i += batch) {
      const part = chunks.slice(i, i + batch);
      const vectors = await this.ollama.embed(part.map((c) => c.text));
      for (let j = 0; j < part.length; j++) {
        await this.db.pool.query(
          'INSERT INTO chunks (source, page, chunk_index, content, embedding) VALUES ($1, $2, $3, $4, $5::vector)',
          [source, part[j].page, part[j].index, part[j].text, `[${vectors[j].join(',')}]`],
        );
      }
      this.state.done = Math.min(i + batch, chunks.length);
    }
    } finally {
      this.state.running = false;
      this.state.finishedAt = Date.now();
    }
    return { source, pages: text.length, chunks: chunks.length };
  }
}
