-- enable the vector type
CREATE EXTENSION IF NOT EXISTS vector;

-- one row per chunk of the book; bge-m3 makes 1024-number vectors
CREATE TABLE IF NOT EXISTS chunks (
    id          SERIAL PRIMARY KEY,
    source      TEXT NOT NULL,
    page        INT,
    chunk_index INT NOT NULL,
    content     TEXT NOT NULL,
    embedding   vector(1024) NOT NULL
);

-- approximate nearest-neighbour index, cosine distance
CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);
