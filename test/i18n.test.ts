import assert from "node:assert/strict";
import test from "node:test";
import { formatMessage, getLocalizedSeedData, MESSAGES, type MessageKey } from "../src/ui/i18n.ts";

const BANNED_ZH_TERMS = ["负责人", "句柄", "赋能", "抓手", "单一事实源"];

test("every UI key has non-empty zh-Hans and en copy with zero banned terms", () => {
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
  }
});

test("formatMessage interpolates variables and localized seed matches locale", () => {
  assert.equal(formatMessage("zh-Hans", "studio.prepareDrafts", { count: 6 }), "生成 6 个渠道草稿");
  assert.equal(formatMessage("en", "studio.prepareDrafts", { count: 6 }), "Prepare 6 Drafts");
  assert.ok(getLocalizedSeedData("zh-Hans").title.includes("长寿"));
  assert.ok(getLocalizedSeedData("en").title.includes("Longevity"));
});
