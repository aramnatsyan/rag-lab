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

  // one grounded answer from the local chat model, low temperature = less invention
  async chat(system: string, user: string): Promise<string> {
    const res = await fetch(`${this.url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.chatModel,
        stream: false,
        options: { temperature: 0.1 },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`chat failed: ${res.status}`);
    const data = (await res.json()) as { message: { content: string } };
    return data.message.content.trim();
  }
}
