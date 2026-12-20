import type { Window } from "happy-dom";

export function createArticleFixture(session: { active: string }): {
  readonly violations: readonly string[];
  savedArticles(): readonly string[];
  mount(win: Window, url: string): boolean;
};
