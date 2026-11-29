export interface Chunk {
  page: number;
  index: number;
  text: string;
}

// split each page into overlapping windows of words, so a sentence on a boundary is not lost
export function chunkPages(pages: string[], size = 180, overlap = 40): Chunk[] {
  const chunks: Chunk[] = [];
  let index = 0;
  pages.forEach((pageText, i) => {
    const words = pageText.split(/\s+/).filter(Boolean);
    if (words.length < 20) return; // skip near-empty pages (covers, blanks)
    for (let start = 0; start < words.length; start += size - overlap) {
      const text = words.slice(start, start + size).join(' ');
      chunks.push({ page: i + 1, index: index++, text });
      if (start + size >= words.length) break;
    }
  });
  return chunks;
}
