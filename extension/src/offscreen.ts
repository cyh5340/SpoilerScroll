// Runs the on-device embedding model. Service workers cannot load the WASM runtime, so it lives in an offscreen page.
// It keeps one vector per distinct title, compares post titles with history titles, and reports only close pairs.
// Offscreen pages only get chrome.runtime, so the background picks which titles are worth comparing (comparableTitles).
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { MODELS, REPORT_FLOOR, type ModelKey, type SemanticStatus } from './semantic';

// The runtime is bundled; only model weights are fetched, from Hugging Face, once per model.
env.allowLocalModels = false;
env.useWasmCache = false;
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean } };
onnx.wasm!.wasmPaths = { mjs: chrome.runtime.getURL('ort/ort-wasm-simd-threaded.mjs'), wasm: chrome.runtime.getURL('ort/ort-wasm-simd-threaded.wasm') };
onnx.wasm!.numThreads = 1;
const MODEL_CACHE = 'transformers-cache';
const BATCH = 16;
// Post vectors kept for comparing against history that is indexed later; older ones are dropped first.
const MAX_POSTS = 3000;

export type OffscreenMessage =
 | { target: 'offscreen'; type: 'LOAD'; model: ModelKey; languages: string[] }
 | { target: 'offscreen'; type: 'HISTORY'; titles: string[] }
 | { target: 'offscreen'; type: 'SIMILAR'; posts: { id: string; text: string }[] }
 | { target: 'offscreen'; type: 'STATUS' }
 | { target: 'offscreen'; type: 'REMOVE' };

let session: Session | undefined, sessions = 0;
class Session {
  status: SemanticStatus;
  private extractor: Promise<FeatureExtractionPipeline>;
  private db = openDb();
  private stored = new Map<string, Float32Array>();
  private storedReady: Promise<void>;
  /** History rows: one per distinct title that has a vector, appended as indexing proceeds. */
  private rows: { text: string; vec: Float32Array }[] = [];
  private rowOf = new Set<string>();
  private historyTitles = new Set<string>();
  private posts = new Map<string, { vec: Float32Array; hits: Record<string, number> }>();
  private postQueue = new Set<string>();
  private historyQueue = new Set<string>();
  private running = false;
  private disposed = false;
  readonly id = ++sessions + Date.now();
  constructor(readonly model: ModelKey, readonly languages: string) {
    this.status = { state: 'downloading', session: this.id, model, progress: 0 };
    const id = MODELS[model].id;
    this.extractor = pipeline('feature-extraction', id, { dtype: 'q8', device: 'wasm', progress_callback: (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file?.endsWith('.onnx') && this.status.state === 'downloading') this.status.progress = Math.round(p.progress ?? 0);
    } }) as Promise<FeatureExtractionPipeline>;
    this.extractor.then(() => { this.status.state = 'indexing'; this.updateProgress(); void this.run(); },
      error => { this.status = { state: 'error', session: this.id, model, error: error instanceof Error ? error.message : String(error) }; });
    this.storedReady = this.db.then(db => loadVectors(db, id, this.stored)).catch(() => {});
  }
  setHistory(titles: string[]) {
    this.historyTitles = new Set(titles);
    for (const title of titles) if (!this.rowOf.has(title)) this.historyQueue.add(title);
    this.updateProgress(); void this.run();
  }
  similar(posts: { id: string; text: string }[]) {
    const results: Record<string, Record<string, number>> = {};
    for (const { id, text } of posts) {
      const post = this.posts.get(text);
      if (post) {
        // Refresh its place so posts still on screen are the last to be dropped.
        this.posts.delete(text); this.posts.set(text, post);
        const hits = Object.entries(post.hits).filter(([title]) => this.historyTitles.has(title));
        if (hits.length) results[id] = Object.fromEntries(hits);
      } else this.postQueue.add(text);
    }
    void this.run();
    return results;
  }
  private updateProgress() {
    if (this.status.state !== 'indexing' && this.status.state !== 'ready') return;
    const total = this.historyTitles.size, pending = [...this.historyQueue].filter(t => this.historyTitles.has(t)).length;
    this.status = { state: pending ? 'indexing' : 'ready', session: this.id, model: this.model, indexed: total - pending, total };
  }
  /** Embeds queued texts in small batches, posts on screen first, yielding between batches. */
  private async run() {
    if (this.running || this.status.state === 'downloading' || this.status.state === 'error') return;
    this.running = true;
    try {
      const extractor = await this.extractor;
      await this.storedReady;
      while (!this.disposed && (this.postQueue.size || this.historyQueue.size)) {
        const batch: { text: string; post: boolean }[] = [];
        for (const [queue, post] of [[this.postQueue, true], [this.historyQueue, false]] as const)
          for (const text of queue) { if (batch.length >= BATCH) break; queue.delete(text); batch.push({ text, post }); }
        const todo = batch;
        const missing = todo.filter(item => !this.stored.has(item.text));
        if (missing.length) {
          const output = await extractor(missing.map(item => item.text), { pooling: 'mean', normalize: true });
          const dims = output.dims[1], data = output.data as Float32Array;
          const fresh: [string, Float32Array][] = missing.map((item, i) => [item.text, data.slice(i * dims, (i + 1) * dims)]);
          for (const [text, vec] of fresh) this.stored.set(text, vec);
          void this.db.then(db => saveVectors(db, MODELS[this.model].id, fresh)).catch(() => {});
        }
        if (this.disposed) return;
        for (const { text, post } of todo) post ? this.addPost(text, this.stored.get(text)!) : this.addRow(text, this.stored.get(text)!);
        this.updateProgress();
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    } catch (error) {
      this.status = { state: 'error', session: this.id, model: this.model, error: error instanceof Error ? error.message : String(error) };
    } finally { this.running = false; }
  }
  private addRow(text: string, vec: Float32Array) {
    if (this.rowOf.has(text)) return;
    this.rowOf.add(text); this.rows.push({ text, vec });
    for (const post of this.posts.values()) { const s = dot(post.vec, vec); if (s >= REPORT_FLOOR) post.hits[text] = s; }
  }
  private addPost(text: string, vec: Float32Array) {
    const hits: Record<string, number> = {};
    for (const row of this.rows) { const s = dot(vec, row.vec); if (s >= REPORT_FLOOR) hits[row.text] = s; }
    this.posts.set(text, { vec, hits });
    if (this.posts.size > MAX_POSTS) this.posts.delete(this.posts.keys().next().value!);
  }
  dispose() { this.disposed = true; void this.extractor.then(e => e.dispose()).catch(() => {}); void this.db.then(db => db.close()).catch(() => {}); }
}
function dot(a: Float32Array, b: Float32Array) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

// Vectors persist across browser restarts, keyed by model and exact title, so history is indexed once.
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('spoilerscroll-vectors', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('vectors');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const keyRange = (modelId: string) => IDBKeyRange.bound(`${modelId}\n`, `${modelId}\n￿`);
function loadVectors(db: IDBDatabase, modelId: string, into: Map<string, Float32Array>): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = db.transaction('vectors').objectStore('vectors').openCursor(keyRange(modelId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(); return; }
      into.set(String(cursor.key).slice(modelId.length + 1), cursor.value as Float32Array);
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
}
function saveVectors(db: IDBDatabase, modelId: string, vectors: [string, Float32Array][]): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vectors', 'readwrite');
    for (const [text, vec] of vectors) tx.objectStore('vectors').put(vec, `${modelId}\n${text}`);
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
}

async function remove() {
  session?.dispose(); session = undefined;
  await caches.delete(MODEL_CACHE);
  await new Promise<void>(resolve => { const r = indexedDB.deleteDatabase('spoilerscroll-vectors'); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
}

chrome.runtime.onMessage.addListener((message: OffscreenMessage, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== 'offscreen') return;
  switch (message.type) {
    case 'LOAD': {
      const languages = [...message.languages].sort().join();
      if (!session || session.model !== message.model || session.languages !== languages || session.status.state === 'error') {
        session?.dispose(); session = new Session(message.model, languages);
      }
      respond(session.status); return;
    }
    case 'HISTORY': session?.setHistory(message.titles); respond(true); return;
    case 'SIMILAR': respond(session?.similar(message.posts) ?? {}); return;
    case 'STATUS': respond(session?.status ?? { state: 'off' }); return;
    case 'REMOVE': void remove().then(() => respond(true)); return true;
  }
});
