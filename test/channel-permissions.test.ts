import assert from "node:assert/strict";
import test from "node:test";
import { getComposerAdapter } from "../src/adapters/registry.ts";
import type { ChannelId, PublishJob } from "../src/contracts/composer.ts";
import { getHostOriginsForChannels } from "../src/core/channel-permissions.ts";
import { ALL_PROBE_CHANNELS } from "../src/core/material-usage.ts";
import { runChannelPreflight } from "../src/core/preflight.ts";

test("every UI and Side Panel venue social channel maps to explicit optional_host_permissions origins", () => {
  const allExposed: readonly ChannelId[] = [...ALL_PROBE_CHANNELS, "medium", "threads"];
  for (const ch of allExposed) {
    const origins = getHostOriginsForChannels([ch]);
    assert.ok(origins.length > 0, `expected host origins for ${ch}`);
  }
  const deduped = getHostOriginsForChannels(["x", "x-article", "x-long", "substack", "substack-note", "medium", "threads"]);
  assert.deepEqual(deduped, [
    "https://x.com/*",
    "https://twitter.com/*",
    "https://substack.com/*",
    "https://*.substack.com/*",
    "https://medium.com/*",
    "https://www.threads.net/*",
  ]);
});

test("preflight does not flag not-signed-in before optional host permission is granted", () => {
  const adapter = getComposerAdapter("x");
  assert.ok(adapter);
  const job: PublishJob = {
    jobId: "job-perm-1",
    origin: "extension",
    surface: "studio",
    cityHost: "zuchiangmai.com",
    authorDid: "did:zu:alice",
    entityId: "me",
    draftId: "draft-1",
    contentCid: "cid-1",
    targets: [{ id: "acc-x", channel: "x" }],
    work: {
      kind: "short",
      segments: [{ text: "Hello Zuzalu", media: [] }],
      tags: [],
    },
  };

  const beforeGrant = runChannelPreflight({
    job,
    adapter,
    session: { channel: "x", signedIn: false, permissionGranted: false },
  });
  assert.equal(beforeGrant.some((i) => i.code === "not-signed-in"), false);

  const afterGrantLoggedOut = runChannelPreflight({
    job,
    adapter,
    session: { channel: "x", signedIn: false, permissionGranted: true },
  });
  assert.equal(afterGrantLoggedOut.some((i) => i.code === "not-signed-in"), true);
});
