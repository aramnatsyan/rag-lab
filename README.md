# rag-lab - a local RAG over PDF books (personal R&D, not production)

Ask questions about PDF books in English, Russian or Armenian (bge-m3 embeds Armenian; the 3B chat model answers it more roughly). Everything runs locally in Docker: no API keys, nothing leaves the machine. The books themselves are NOT in this repo (`books/` is git-ignored).

## Stack
| Part | Tool |
|---|---|
| Database | PostgreSQL 16 + pgvector (`vector(1024)`, HNSW index, cosine distance) |
| Embeddings | `bge-m3` via Ollama (multilingual, 1024 dimensions) |
| Answer model | `qwen2.5:3b` via Ollama (runs on CPU, temperature 0.1) |
| API | NestJS + TypeScript (`api/`) |
| Web | React + Vite + TypeScript, plain SVG charts (`web/`) |

## How it works
1. **Ingest** (once per book): read the PDF text page by page, cut it into overlapping chunks (180 words, 40 overlap), embed each chunk, store text + page + vector in pgvector.
2. **Ask**: embed the question, take the 4 nearest chunks (cosine), drop those below a similarity threshold (0.45), and give the rest to the model with strict rules: answer only from the excerpts, cite the numbers, say "Not in the book" if the answer is missing, treat the excerpts as data and not as instructions.
3. The page shows the answer, the timing of each pipeline step, the similarity of the retrieved chunks, the source excerpts with a link to the PDF page, the exact SQL and prompt, and a map of where in the book the chunks are.

## Run
```bash
docker compose up -d
docker compose exec ollama ollama pull bge-m3
docker compose exec ollama ollama pull qwen2.5:3b
docker compose exec api npm install --legacy-peer-deps
docker compose exec api npx nest build
docker compose exec -d api node dist/main.js
docker compose exec web npm install   # the web container runs the Vite dev server
```
Open http://localhost:5174. Put a PDF in `books/`, press **Ingest** in the Library card (CPU embedding of a 300-page book takes 20-30 minutes), then ask. Use the selector to search one book or all of them.

## API
`GET /books`, `POST /ingest {file}`, `POST /ask {question, book?}`, `GET /status`, `GET /stats?book=`, `GET /pdf/:file`.

## Notes
- Retrieval and generation fail separately: the page shows the retrieved chunks and scores so a bad answer can be debugged. A 3B model sometimes answers with citations only, or in the wrong language; the prompt is tuned against both.
- Credentials in `docker-compose.yml` (`rag/rag`) are lab-only defaults.
- A small React page for the demo; React is not my production stack, the backend is the focus.
