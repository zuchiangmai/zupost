import assert from "node:assert/strict";
import test from "node:test";
import { ManuscriptLoroStore } from "../src/core/manuscript-loro.ts";

test("ManuscriptLoroStore syncs concurrent human and sandbox edits via LoroDoc without clobbering prose", () => {
  const human = new ManuscriptLoroStore();
  human.setMeta({
    title: "Longevity Biomarkers",
    lead: "Initial subtitle",
    eventId: "ev-longevity",
  });
  human.setBodyText("Human drafted opening paragraph.");

  const sandbox = human.fork();
  sandbox.proposeSuggestion({
    id: "sug-01",
    authorLabel: "Sandbox Agent",
    kind: "insert-figure",
    summary: "Insert Slide 4",
    proposedText: "Figure 4: Post-meal glucose recovery curve.",
    createdAt: 1796820000000,
  });

  human.setMeta({ title: "Longevity Biomarkers in Clinical Practice" });
  human.importUpdate(sandbox.exportUpdate());

  const merged = human.snapshot();
  assert.equal(merged.title, "Longevity Biomarkers in Clinical Practice");
  assert.equal(merged.bodyMarkdown, "Human drafted opening paragraph.");
  assert.equal(merged.suggestions.length, 1);

  human.resolveSuggestion("sug-01", true);
  const afterAccept = human.snapshot();
  assert.equal(afterAccept.suggestions.length, 0);
  assert.ok(afterAccept.bodyMarkdown.includes("Human drafted opening paragraph."));
  assert.ok(afterAccept.bodyMarkdown.includes("Figure 4: Post-meal glucose recovery curve."));
});

test("ManuscriptLoroStore tracks Synced vs Customized overrides with deterministic Reset", () => {
  const store = new ManuscriptLoroStore();
  assert.equal(store.getChannelSyncMode("linkedin"), "synced");

  store.setChannelOverride("linkedin", {
    title: "8-Slide Metabolic Deck",
    destinationSubtarget: "ZuChiangMai Page",
  });
  assert.equal(store.getChannelSyncMode("linkedin"), "customized");
  assert.equal(store.snapshot().overrides.linkedin?.destinationSubtarget, "ZuChiangMai Page");

  store.resetChannelOverride("linkedin");
  assert.equal(store.getChannelSyncMode("linkedin"), "synced");
  assert.equal(store.snapshot().overrides.linkedin, undefined);
});
