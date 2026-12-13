import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import type { InjectResult, ThreadInjectPayload } from "../src/adapters/inject-types.ts";
import {
  injectFarcasterMainWorld,
  probePageActiveHandleMainWorld,
} from "../src/adapters/overseas-injectors.ts";
import { getComposerAdapter } from "../src/adapters/registry.ts";
import { getHostOriginsForChannels } from "../src/core/channel-permissions.ts";
import { PLATFORM_FAMILIES } from "../src/core/material-usage.ts";
import { receiptPermalink } from "../src/core/runner.ts";

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function isInjectResult(value: unknown): value is InjectResult {
  if (!value || typeof value !== "object") return false;
  return "ok" in value && typeof value.ok === "boolean" && "draftUrl" in value && typeof value.draftUrl === "string";
}

async function runInPage<T>(
  win: Window,
  fn: (arg: T) => Promise<InjectResult>,
  arg: T,
): Promise<InjectResult> {
  const factory = win.Function(`return (${fn.toString()});`);
  const evaluated: unknown = factory();
  if (typeof evaluated !== "function") {
    throw new Error("Injector did not evaluate in the page.");
  }
  const raw: unknown = await evaluated(arg);
  if (!isInjectResult(raw)) throw new Error("Injector returned an unexpected value.");
  return raw;
}

function runSyncInPage(win: Window, fn: () => string): string {
  const factory = win.Function(`return (${fn.toString()});`);
  const evaluated: unknown = factory();
  if (typeof evaluated !== "function") {
    throw new Error("Probe did not evaluate in the page.");
  }
  const raw: unknown = evaluated();
  return typeof raw === "string" ? raw : "";
}

test("Farcaster exposes optional_host_permissions, family metadata, and dual-domain receipt validation", () => {
  const family = PLATFORM_FAMILIES.find((f) => f.id === "farcaster");
  assert.ok(family);
  assert.equal(family.defaultChannel, "farcaster");

  const origins = getHostOriginsForChannels(["farcaster"]);
  assert.deepEqual(origins, ["https://farcaster.xyz/*", "https://warpcast.com/*"]);

  const adapter = getComposerAdapter("farcaster");
  assert.ok(adapter);
  assert.equal(adapter.composeUrl, "https://farcaster.xyz/~/compose");
  assert.equal(adapter.maxSegmentChars, 320);
  assert.equal(adapter.maxMediaPerSegment, 2);

  assert.equal(
    receiptPermalink("farcaster", "https://farcaster.xyz/alice/0x1a2b3c4d", "@alice", "alice"),
    "https://farcaster.xyz/alice/0x1a2b3c4d",
  );
  assert.equal(
    receiptPermalink("farcaster", "https://warpcast.com/alice/0x9f8e7d6c?ref=feed", "@alice", "alice"),
    "https://warpcast.com/alice/0x9f8e7d6c",
  );
  assert.equal(
    receiptPermalink("farcaster", "https://farcaster.xyz/~/compose", "@alice", "alice"),
    undefined,
  );
  assert.equal(
    receiptPermalink("farcaster", "https://farcaster.xyz/bob/0x1a2b3c4d", "@alice", "alice"),
    undefined,
  );
});

test("Farcaster injector fills multi-cast thread and images without clicking public Cast button", async () => {
  const win = new Window({ url: "https://farcaster.xyz/~/compose?channelKey=zuzalu" });
  let publicCastClicks = 0;

  win.document.body.innerHTML = [
    '<nav><a href="/~/notifications">Notifications</a><a title="Profile" href="/alice">Profile</a></nav>',
    '<div role="dialog">',
    '<div class="cast-slot">',
    '<div role="textbox" contenteditable="true" class="cast-editor"></div>',
    '<input type="file" accept="image/png,image/jpeg" />',
    "</div>",
    '<button type="button" aria-label="Add cast">+</button>',
    '<button type="button" id="public-cast-btn">Cast</button>',
    "</div>",
  ].join("");

  const addBtn = win.document.querySelector('button[aria-label="Add cast"]');
  assert.ok(addBtn);
  addBtn.addEventListener("click", () => {
    const dialog = win.document.querySelector('div[role="dialog"]');
    if (!dialog) return;
    const slot = win.document.createElement("div");
    slot.innerHTML = [
      '<div role="textbox" contenteditable="true" class="cast-editor"></div>',
      '<input type="file" accept="image/png,image/jpeg" />',
    ].join("");
    dialog.insertBefore(slot, addBtn);
  });

  const publicCastBtn = win.document.querySelector("#public-cast-btn");
  assert.ok(publicCastBtn);
  publicCastBtn.addEventListener("click", () => {
    publicCastClicks += 1;
  });

  assert.equal(runSyncInPage(win, probePageActiveHandleMainWorld), "alice");

  const payload: ThreadInjectPayload = {
    expectedHandle: "@alice",
    tags: [],
    destinationSubtarget: "/zuzalu",
    segments: [
      {
        text: "Longevity roundtable notes from Chiang Mai (1/2)",
        files: [
          { name: "slide-1.png", mime: "image/png", base64: TINY_PNG },
          { name: "slide-2.png", mime: "image/png", base64: TINY_PNG },
        ],
      },
      {
        text: "Full illustrated essay and ApoB takeaways (2/2)",
        files: [],
      },
    ],
  };

  const res = await runInPage(win, injectFarcasterMainWorld, payload);
  assert.equal(res.ok, true);
  assert.equal(res.activeHandle, "alice");
  assert.equal(publicCastClicks, 0);

  const editors = win.document.querySelectorAll(".cast-editor");
  assert.equal(editors.length, 2);
  assert.equal(editors[0]?.textContent, "Longevity roundtable notes from Chiang Mai (1/2)");
  assert.equal(editors[1]?.textContent, "Full illustrated essay and ApoB takeaways (2/2)");

  const inputs = win.document.querySelectorAll('input[type="file"]');
  const firstInput = inputs[0];
  assert.ok(firstInput && "files" in firstInput);
  const attachedCount = (firstInput as { readonly files?: { readonly length: number } | null }).files?.length ?? 0;
  assert.equal(attachedCount, 2);
});

test("Farcaster injector stops on account mismatch and login wall", async () => {
  const mismatchWin = new Window({ url: "https://farcaster.xyz/~/compose" });
  mismatchWin.document.body.innerHTML = [
    '<nav><a title="Profile" href="/bob">Profile</a></nav>',
    '<div role="dialog"><div role="textbox" contenteditable="true"></div></div>',
  ].join("");

  const mismatch = await runInPage(mismatchWin, injectFarcasterMainWorld, {
    expectedHandle: "@alice",
    tags: [],
    segments: [{ text: "Hello Farcaster", files: [] }],
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, "account-mismatch");
  assert.equal(mismatch.activeHandle, "bob");

  const loggedOutWin = new Window({ url: "https://farcaster.xyz/~/compose" });
  loggedOutWin.document.body.innerHTML = '<main><button type="button">Sign in</button></main>';
  const loggedOut = await runInPage(loggedOutWin, injectFarcasterMainWorld, {
    tags: [],
    segments: [{ text: "Hello Farcaster", files: [] }],
  });
  assert.equal(loggedOut.ok, false);
  assert.equal(loggedOut.code, "not-signed-in");
});
