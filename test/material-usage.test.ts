import assert from "node:assert/strict";
import test from "node:test";
import type { CityMaterialItem } from "../src/contracts/composer.ts";
import {
  buildMaterialUsageIndex,
  cleanMaterialTitle,
  lookupMaterialUsage,
  PLATFORM_FAMILIES,
} from "../src/core/material-usage.ts";

test("PLATFORM_FAMILIES exposes multi-format choices for X, LinkedIn, and Substack", () => {
  const x = PLATFORM_FAMILIES.find((f) => f.id === "x");
  const li = PLATFORM_FAMILIES.find((f) => f.id === "linkedin");
  const sub = PLATFORM_FAMILIES.find((f) => f.id === "substack");

  assert.deepEqual(
    x?.formats.map((f) => f.channel),
    ["x-article", "x", "x-long"],
  );
  assert.deepEqual(
    li?.formats.map((f) => f.channel),
    ["linkedin", "linkedin-article"],
  );
  assert.deepEqual(
    sub?.formats.map((f) => f.channel),
    ["substack", "substack-note"],
  );
});

test("buildMaterialUsageIndex tracks unused, draft, and published asset provenance across city and local state", () => {
  const index = buildMaterialUsageIndex({
    cityDrafts: [
      {
        id: "cd-1",
        format: "article",
        title: "Demo Day Notes",
        lead: "",
        plainText: "",
        fromRefs: ["arc:p2"],
        mediaCount: 1,
        updatedAt: 1000,
      },
    ],
    localDrafts: [],
    posted: [
      {
        key: "note-1",
        at: 2000,
        title: "Longevity Roundtable",
        excerpt: "",
        fromRefs: ["arc:p1"],
        receipts: [
          { platform: "substack", url: "https://zuchiangmai.substack.com/p/longevity" },
          { platform: "x-article", url: "https://x.com/zuchiangmai/status/123" },
        ],
      },
    ],
  });

  const makeMat = (id: string, ref: string): CityMaterialItem => ({
    id,
    ref,
    pool: "archive",
    kind: "image",
    title: id,
  });

  const u1 = lookupMaterialUsage(index, makeMat("p1", "arc:p1"));
  assert.equal(u1.status, "published");
  assert.equal(u1.channelCount, 2);
  assert.equal(u1.publishedPosts[0]?.title, "Longevity Roundtable");

  const u2 = lookupMaterialUsage(index, makeMat("p2", "arc:p2"));
  assert.equal(u2.status, "draft");
  assert.equal(u2.draftPosts[0]?.title, "Demo Day Notes");

  const u3 = lookupMaterialUsage(index, makeMat("p3", "arc:p3"));
  assert.equal(u3.status, "unused");
});

test("cleanMaterialTitle strips raw camera and date-prefixed filenames down to fallback", () => {
  assert.equal(cleanMaterialTitle("DSC04819.JPG", ""), "");
  assert.equal(cleanMaterialTitle("20261208-DSC04819.jpg", ""), "");
  assert.equal(cleanMaterialTitle("PXL_20261208_142233.jpg", ""), "");
  assert.equal(cleanMaterialTitle("_DSC1234.JPG", ""), "");
  assert.equal(cleanMaterialTitle("media.jpg", ""), "");
  assert.equal(cleanMaterialTitle("DSC04819.JPG", "Photo"), "Photo");
  assert.equal(cleanMaterialTitle("Roundtable Overview.png", ""), "Roundtable Overview");
  assert.equal(cleanMaterialTitle("90 天血糖与 ApoB 核心结论", ""), "90 天血糖与 ApoB 核心结论");
});
