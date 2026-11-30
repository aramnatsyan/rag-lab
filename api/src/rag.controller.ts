import { BadRequestException, Body, Controller, Get, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { basename, join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { IngestService } from './ingest.service.js';
import { RagService } from './rag.service.js';
import { DbService } from './db.service.js';

@Controller()
export class RagController {
  constructor(
    private readonly ingest: IngestService,
    private readonly rag: RagService,
    private readonly db: DbService,
  ) {}

  @Get('status') // what is stored, and the progress of a running ingest
  async status() {
    const { rows } = await this.db.pool.query('SELECT count(*)::int AS chunks, coalesce(max(page), 0) AS pages FROM chunks');
    return { stored: rows[0], ingest: this.ingest.state };
  }

  @Get('stats') // chunk statistics for the charts
  async stats(@Query('book') book?: string) {
    const w = book ? 'WHERE source = $1' : '';
    const args = book ? [book] : [];
    const per = await this.db.pool.query(`SELECT page, count(*)::int AS n, avg(length(content))::int AS chars FROM chunks ${w} GROUP BY page ORDER BY page`, args);
    const tot = await this.db.pool.query(`SELECT count(*)::int AS chunks, coalesce(avg(length(content)),0)::int AS avg_chars, pg_size_pretty(pg_total_relation_size('chunks')) AS size FROM chunks ${w}`, args);
    return { perPage: per.rows, ...tot.rows[0], dims: 1024, index: 'HNSW (vector_cosine_ops)' };
  }

  @Get('pdf/:file') // lets the page open the book at a given page (local use only)
  pdf(@Param('file') file: string) {
    const name = basename(file);
    if (!name.toLowerCase().endsWith('.pdf')) throw new BadRequestException('pdf only');
    return new StreamableFile(createReadStream(join(process.env.BOOKS_DIR ?? '/books', name)), { type: 'application/pdf', disposition: 'inline' });
  }

  @Get('books') // PDFs in the books folder, with how many chunks each one has in the database
  async books() {
    const files = (await readdir(process.env.BOOKS_DIR ?? '/books')).filter((f) => f.toLowerCase().endsWith('.pdf'));
    const { rows } = await this.db.pool.query('SELECT source, count(*)::int AS n FROM chunks GROUP BY source');
    const counts = new Map<string, number>(rows.map((r) => [r.source as string, r.n as number]));
    return files.map((file) => ({ file, chunks: counts.get(file) ?? 0 }));
  }

  @Post('ingest')
  async doIngest(@Body() body: { file?: string }) {
    if (!body?.file || !body.file.toLowerCase().endsWith('.pdf')) throw new BadRequestException('file must be a .pdf name');
    return this.ingest.start(body.file);
  }

  @Post('ask')
  async ask(@Body() body: { question?: string; book?: string }) {
    const q = body?.question?.trim();
    if (!q || q.length > 500) throw new BadRequestException('question must be 1-500 characters');
    return this.rag.ask(q, body.book || undefined);
  }

  // same as /ask, but streams one JSON line per stage so the page can show progress
  @Post('ask-stream')
  async askStream(@Body() body: { question?: string; book?: string }, @Res() res: any) {
    const q = body?.question?.trim();
    if (!q || q.length > 500) throw new BadRequestException('question must be 1-500 characters');
    res.setHeader('Content-Type', 'application/x-ndjson');
    const send = (o: object) => res.write(JSON.stringify(o) + '\n');
    try {
      const result = await this.rag.ask(q, body.book || undefined, 4, (msg, pct) => send({ type: 'progress', msg, pct }));
      send({ type: 'result', result });
    } catch (e) {
      send({ type: 'error', msg: (e as Error).message });
    }
    res.end();
  }
}
