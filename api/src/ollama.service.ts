import { Injectable } from '@nestjs/common';

@Injectable()
export class OllamaService {
  private readonly url = process.env.OLLAMA_URL ?? 'http://localhost:11434';
  readonly embedModel = process.env.EMBED_MODEL ?? 'bge-m3';
  readonly chatModel = process.env.CHAT_MODEL ?? 'qwen2.5:3b';

  // texts -> vectors (bge-m3 is multilingual and needs no task prefix)
  async embed(texts: string[]): Promise<number[][]> {
    const res = await fetch(`${this.url}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.embedModel, input: texts }),
    });
    if (!res.ok) throw new Error(`embed failed: ${res.status}`);
    const data = (await res.json()) as { embeddings: number[][] };
    return data.embeddings;
  }

  // one grounded answer from the local chat model, streamed so the caller can show progress
  async chat(system: string, user: string, onToken?: (count: number) => void): Promise<string> {
    const res = await fetch(`${this.url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.chatModel,
        stream: true,
        options: { temperature: 0.1, num_predict: 400 },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok || !res.body) throw new Error(`chat failed: ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let out = '';
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines.filter(Boolean)) {
        const part = JSON.parse(line) as { message?: { content: string } };
        if (part.message?.content) { out += part.message.content; onToken?.(++n); }
      }
    }
    return out.trim();
  }
}
