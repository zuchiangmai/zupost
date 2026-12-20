import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { detectInitialLocale, formatMessage, MESSAGES, type MessageKey } from "../src/ui/i18n.ts";

const BANNED_ZH_TERMS = [
  "负责人",
  "句柄",
  "赋能",
  "抓手",
  "单一事实源",
  "Tiptap",
  "Loro",
  "图文稿",
  "笔记",
  "纪要",
  "讲稿",
  "手稿",
  "回放转文章",
  "转为文章",
  "载入回放",
  "回放提炼",
  "幻灯片",
];
const BANNED_EN_TERMS = [
  "Edited transcript",
  "Illustrated story",
  "Illustrated Deck",
  "Primary Essay",
  "Convert to Essay",
  "Notes & Files",
  "Convert to Article",
  "Converted replay",
  "Convert Replay",
  "Summary",
];

test("every UI key has non-empty zh-Hans and en copy with zero banned or engineer-jargon terms", () => {
  const enKeys = Object.keys(MESSAGES.en) as MessageKey[];
  const zhKeys = Object.keys(MESSAGES["zh-Hans"]) as MessageKey[];
  assert.deepEqual([...zhKeys].sort(), [...enKeys].sort());

  assert.equal(MESSAGES["zh-Hans"]["studio.story"], "回顾稿");
  assert.equal(MESSAGES.en["studio.story"], "Recap");
  assert.equal(MESSAGES["zh-Hans"]["studio.manuscript"], "回顾稿");
  assert.equal(MESSAGES.en["studio.manuscript"], "Recap");
  assert.equal(MESSAGES["zh-Hans"]["venue.recapPill"], "回顾稿");
  assert.equal(MESSAGES.en["venue.recapPill"], "Recap");
  assert.equal(MESSAGES["zh-Hans"]["hub.catRecaps"], "回顾稿");
  assert.equal(MESSAGES.en["hub.catRecaps"], "Recaps");
  assert.equal(MESSAGES["zh-Hans"]["hub.catArticles"], "文章");
  assert.equal(MESSAGES.en["hub.catArticles"], "Articles");
  assert.equal(MESSAGES["zh-Hans"]["modal.importRecap"], "导入回顾稿");
  assert.equal(MESSAGES.en["modal.importRecap"], "Import Recap");
  assert.equal(MESSAGES["zh-Hans"]["modal.importArticle"], "导入文章");
  assert.equal(MESSAGES.en["modal.importArticle"], "Import Article");
  assert.equal(MESSAGES["zh-Hans"]["studio.recapLoaded"], "已导入回顾稿。");
  assert.equal(MESSAGES.en["studio.recapLoaded"], "Imported Recap.");
  assert.equal(MESSAGES["zh-Hans"]["studio.articleLoaded"], "已导入文章。");
  assert.equal(MESSAGES.en["studio.articleLoaded"], "Imported Article.");
  assert.equal(MESSAGES["zh-Hans"]["studio.recapToThreadLoaded"], "已将回顾稿提炼为串推。");
  assert.equal(MESSAGES.en["studio.recapToThreadLoaded"], "Distilled Recap into thread.");
  assert.equal(MESSAGES.en["studio.settingsSummaryHead"], "Subtitle & Lead");
  assert.equal(MESSAGES["zh-Hans"]["modal.converting"], "提取课件页中…");
  assert.equal(MESSAGES["zh-Hans"]["modal.loadingSlides"], "正在载入课件…");
  assert.equal(
    MESSAGES["zh-Hans"]["studio.editorPlaceholder"],
    "开始写作，或从右侧素材库点击插入照片、课件与金句…",
  );

  for (const key of enKeys) {
    const zh = MESSAGES["zh-Hans"][key];
    const en = MESSAGES.en[key];
    assert.ok(zh.trim().length > 0, `empty zh-Hans for ${key}`);
    assert.ok(en.trim().length > 0, `empty en for ${key}`);
    if (/\brecaps?\b/i.test(en)) assert.match(zh, /回顾稿/, key);
    if (/\breplays?\b/i.test(en)) assert.match(zh, /回放/, key);
    for (const banned of BANNED_ZH_TERMS) {
      assert.equal(zh.includes(banned), false, `banned term "${banned}" in ${key}`);
    }
    for (const bannedEn of BANNED_EN_TERMS) {
      assert.equal(en.includes(bannedEn), false, `banned English term "${bannedEn}" in ${key}`);
    }
    assert.equal(
      /replay.*(?:into|to)\s+(?:article|thread)/i.test(en),
      false,
      `string "${en}" in ${key} must not claim converting a Replay into an article or thread`,
    );
    assert.equal(
      /回放.*(?:生成|转为|提炼).*(?:文章|串推)/.test(zh),
      false,
      `string "${zh}" in ${key} must not claim converting a Replay into an article or thread`,
    );
    assert.equal(key === "kind.text" && String(en) === "Note", false, "kind.text must be Text, not Note");
  }
});

test("formatMessage interpolates variables across zh-Hans and en", () => {
  assert.equal(formatMessage("zh-Hans", "studio.prepareDrafts", { count: 4 }), "正在准备 4 个草稿…");
  assert.equal(formatMessage("en", "studio.prepareDrafts", { count: 4 }), "Preparing 4 drafts…");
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
  assert.equal(
    zhLocale.appDesc?.message,
    "连接城邦身份与档案馆素材库的多平台文章与帖子创作分发扩展。",
  );
});
