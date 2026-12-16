/** On-device "meaning" matching: a small sentence-embedding model, downloaded once the user picks languages. */
export type ModelKey = 'english' | 'multilingual';
export interface ModelInfo { id: string; label: string; size: string; threshold: number; }
// Thresholds come from `npm run calibrate`: true matches with different wording scored 0.53–0.95, but two
// titles about the same show or product also score 0.5–0.75, so the base threshold also needs a shared word.
export const MODELS: Record<ModelKey, ModelInfo> = {
  english: { id: 'Xenova/all-MiniLM-L6-v2', label: 'English', size: '23 MB', threshold: 0.55 },
  multilingual: { id: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', label: 'Multilingual', size: '118 MB', threshold: 0.58 },
};
/** Above threshold + STRONG, similar meaning alone is enough; below it, the titles must also share a word. */
export const STRONG = 0.12;
export const SENSITIVITY = { loose: -0.05, balanced: 0, strict: 0.07 } as const;
export type Sensitivity = keyof typeof SENSITIVITY;
/** Languages offered in the popup; codes are what chrome.i18n.detectLanguage reports (region dropped). */
export const LANGUAGES: [code: string, name: string][] = [
  ['en', 'English'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'],
  ['pt', 'Português'], ['it', 'Italiano'], ['nl', 'Nederlands'], ['ru', 'Русский'], ['pl', 'Polski'], ['tr', 'Türkçe'],
  ['ar', 'العربية'], ['hi', 'हिन्दी'], ['vi', 'Tiếng Việt'], ['th', 'ไทย'], ['id', 'Bahasa Indonesia'],
];
/** English alone gets the small English model; any other choice needs the multilingual one. */
export function modelFor(languages: readonly string[]): ModelKey | null {
  if (!languages.length) return null;
  return languages.length === 1 && languages[0] === 'en' ? 'english' : 'multilingual';
}
/** Whether a title-to-title similarity counts as a match. */
export function semanticHit(similarity: number, sharedTitleWords: number, model: ModelKey, sensitivity: Sensitivity): boolean {
  const threshold = MODELS[model].threshold + SENSITIVITY[sensitivity];
  return similarity >= threshold + STRONG || (similarity >= threshold && sharedTitleWords > 0);
}
/** Lowest similarity the offscreen page reports; anything below can never be a hit at any sensitivity. */
export const REPORT_FLOOR = Math.min(...Object.values(MODELS).map(m => m.threshold)) + Math.min(...Object.values(SENSITIVITY));

export type SemanticState = 'off' | 'downloading' | 'indexing' | 'ready' | 'error';
/** `session` changes whenever the offscreen page starts over (new page, model or languages) and needs history again. */
export interface SemanticStatus { state: SemanticState; session?: number; model?: ModelKey; progress?: number; indexed?: number; total?: number; error?: string; }
