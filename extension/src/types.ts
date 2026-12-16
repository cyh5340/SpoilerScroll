import type { HistoryMatch } from './match';
import type { SemanticStatus, Sensitivity } from './semantic';
/** A post or headline link on the page; `text` is its visible surrounding text. */
export interface Candidate { contentId: string; url: string; title: string; text: string; }
export type Action = 'shown' | 'skipped' | 'continued';
/** `languages` empty means meaning matching is off; otherwise its model is downloaded and used for those languages. */
export interface Settings { enabled: boolean; paused: boolean; rangeDays: number; minShared: number; languages: string[]; sensitivity: Sensitivity; }
export interface Store { settings: Settings; stats: Record<Action, number>; }
export type Message =
 | {type: 'STATE'}
 | {type: 'SETTINGS'; patch: Partial<Settings>}
 | {type: 'MATCH'; cards: Candidate[]; pageUrl: string; pageTitle: string}
 | {type: 'ACTION'; action: Action};
export interface Reply { ok: boolean; error?: string; state?: Store; semantic?: SemanticStatus; matches?: Record<string, HistoryMatch[]>; counts?: Record<string, number>; }
export async function send(message: Message): Promise<Reply> {
  return chrome.runtime.sendMessage(message);
}
