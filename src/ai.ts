import type { Answer, Ask } from './ai.worker';

type Body = Ask extends infer A ? (A extends Ask ? Omit<A, 'id'> : never) : never;

/** 與 AI worker 溝通；推論不佔用畫面執行緒 */
export class Ai {
  /** 文字與剪影各用一個執行緒，載入剪影模型時不會卡住搜尋 */
  private workers = { text: this.spawn(), shape: this.spawn() };
  private waiting = new Map<number, { resolve: (a: Answer) => void; reject: (e: Error) => void }>();
  private next = 1;
  ready = { text: false, shape: false };

  private spawn() {
    const worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error) w?.reject(new Error(data.error));
      else w?.resolve(data);
    };
    worker.onerror = (e) => {
      for (const w of this.waiting.values()) w.reject(new Error(e.message || 'AI 執行緒無法啟動'));
      this.waiting.clear();
    };
    return worker;
  }

  private ask(body: Body): Promise<Answer> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.workers[body.type === 'warm' ? body.model : body.type].postMessage({ ...body, id });
    });
  }

  async warm(model: 'text' | 'shape') {
    await this.ask({ type: 'warm', model });
    this.ready[model] = true;
  }

  async text(text: string): Promise<Float32Array> {
    return (await this.ask({ type: 'text', text })).vec!;
  }

  async shape(pixels: Float32Array): Promise<Float32Array> {
    return (await this.ask({ type: 'shape', pixels })).vec!;
  }
}
