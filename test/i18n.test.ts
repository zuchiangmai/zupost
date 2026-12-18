import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { detectInitialLocale, formatMessage, MESSAGES, type MessageKey } from "../src/ui/i18n.ts";

const BANNED_ZH_TERMS = ["负责人", "句柄", "赋能", "抓手", "单一事实源", "Tiptap", "Loro", "图文稿", "笔记"];
const BANNED_EN_TERMS = ["Edited transcript", "Illustrated story", "Illustrated Deck", "Primary Essay", "Convert to Essay", "Notes & Files"];

test("every UI key has non-empty zh-Hans and en copy with zero banned or engineer-jargon terms", () => {
  const enKeys = Object.keys(MESSAGES.en) as MessageKey[];
  const zhKeys = Object.keys(MESSAGES["zh-Hans"]) as MessageKey[];
  assert.deepEqual([...zhKeys].sort(), [...enKeys].sort());

  for (const key of enKeys) {
    const zh = MESSAGES["zh-Hans"][key];
    const en = MESSAGES.en[key];
    assert.ok(zh.trim().length > 0, `empty zh-Hans for ${key}`);
    assert.ok(en.trim().length > 0, `empty en for ${key}`);
    for (const banned of BANNED_ZH_TERMS) {
      assert.equal(zh.includes(banned), false, `banned term "${banned}" in ${key}`);
    }
    for (const bannedEn of BANNED_EN_TERMS) {
      assert.equal(en.includes(bannedEn), false, `banned English term "${bannedEn}" in ${key}`);
    }
    assert.equal(key === "kind.text" && String(en) === "Note", false, "kind.text must be Text, not Note");
  }
});

test("formatMessage interpolates variables across zh-Hans and en", () => {
  assert.equal(formatMessage("zh-Hans", "studio.prepareDrafts", { count: 4 }), "备好 4 个草稿");
  assert.equal(formatMessage("en", "studio.prepareDrafts", { count: 4 }), "Prepare 4 Drafts");
});

test("detectInitialLocale supports both Chinese and English browser environments and Chrome _locales", () => {
  assert.equal(detectInitialLocale(["en-US", "en"], ""), "en");
  assert.equal(detectInitialLocale(["zh-CN", "en"], ""), "zh-Hans");
  assert.equal(detectInitialLocale(["zh-TW"], ""), "zh-Hans");
  assert.equal(detectInitialLocale(["zh-CN"], "?lang=en"), "en");
  assert.equal(detectInitialLocale(["en-US"], "?lang=zh"), "zh-Hans");

  const enLocalePath = path.resolve(import.meta.dirname, "../public/_locales/en/messages.json");
  const zhLocalePath = path.resolve(import.meta.dirname, "../public/_locales/zh_CN/messages.json");
  const enLocale = JSON.parse(fs.readFileSync(enLocalePath, "utf8")) as Record<string, { message: string }>;
  const zhLocale = JSON.parse(fs.readFileSync(zhLocalePath, "utf8")) as Record<string, { message: string }>;
  assert.deepEqual(Object.keys(enLocale).sort(), Object.keys(zhLocale).sort());
  assert.ok(enLocale.appDesc?.message && zhLocale.appDesc?.message);
});
