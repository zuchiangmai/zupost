import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { createArticleFixture } from "../scripts/x-article-bundle.mjs";
import type { DeliveryTarget, PublishJob } from "../src/contracts/composer.ts";
import type { ActiveDeliveryRun } from "../src/contracts/messages.ts";
import { currentTarget, enqueueJob, nextFillable, runForDraft } from "../src/core/delivery-run.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { followArticleLink } from "../src/adapters/x-article-navigation.ts";
import { evaluateInPage, mountPage, type Session } from "./x-page-fixture.ts";

interface Browser {
  readonly session: Session;
  readonly tabs: Map<number, Window>;
  readonly opened: number[];
  readonly loading: Set<number>;
  readonly listeners: Set<(id: number, info: chrome.tabs.TabChangeInfo) => void>;
  readonly activated: number[];
}

function text(win: Window | undefined): string {
  return win?.document.querySelector('[data-testid="tweetTextarea_0"]')?.textContent ?? "";
}

function installBrowser(active: string, beforeScript?: (tabId: number) => Promise<void>): Browser {
  const session: Session = { active, confirmed: 0, cancelled: 0 };
  const tabs = new Map<number, Window>();
  const opened: number[] = [];
  const activated: number[] = [];
  const loading = new Set<number>();
  const listeners = new Set<(id: number, info: chrome.tabs.TabChangeInfo) => void>();
  const view = (id: number) => {
    const win = tabs.get(id);
    if (!win) throw new Error("No such tab.");
    return { id, windowId: 1, status: loading.has(id) ? "loading" : "complete", url: win.location.href };
  };
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      scripting: {
        executeScript: async (input: {
          readonly target: { readonly tabId: number };
          readonly func: () => unknown;
          readonly args?: readonly unknown[];
        }) => {
          await beforeScript?.(input.target.tabId);
          const win = tabs.get(input.target.tabId);
          if (!win) throw new Error("No such tab.");
          return [{ result: await evaluateInPage(win, input.func.toString(), input.args ?? []) }];
        },
      },
      tabs: {
        create: async (props: { readonly url: string }) => {
          const id = 100 + opened.length;
          const win = new Window({ url: props.url });
          mountPage(win, session, props.url);
          tabs.set(id, win);
          opened.push(id);
          return view(id);
        },
        get: async (id: number) => view(id),
        update: async (id: number, props: { readonly url?: string; readonly active?: boolean }) => {
          const win = tabs.get(id);
          if (props.active) activated.push(id);
          if (win && props.url) mountPage(win, session, props.url);
          return view(id);
        },
        remove: async (id: number) => {
          tabs.delete(id);
        },
        group: async () => 1,
        onUpdated: {
          addListener: listeners.add.bind(listeners),
          removeListener: listeners.delete.bind(listeners),
        },
      },
      tabGroups: { update: async () => undefined },
    },
  });
  return { session, tabs, opened, loading, listeners, activated };
}

function makeRunner(): SequentialRunner {
  return new SequentialRunner({ onReceipt: async () => ({ noteKey: "note-1", receiptCount: 1 }) });
}

function xAccount(handle: string): DeliveryTarget {
  return { id: `acc-${handle}`, channel: "x", expectedHandle: `@${handle}` };
}

function job(draftId: string, targets: readonly DeliveryTarget[], jobId = `job-${draftId}`): PublishJob {
  return {
    jobId,
    origin: "extension",
    surface: "studio",
    cityHost: "zuchiangmai.com",
    authorDid: "did:zu:alice",
    entityId: "me",
    draftId,
    contentCid: `cid-${draftId}`,
    targets,
    work: { kind: "short", segments: [{ text: "Memory improves after a full night.", media: [] }], tags: [] },
  };
}

function statesOf(runs: readonly ActiveDeliveryRun[], draftId: string): Record<string, string> {
  const run = runForDraft(runs, draftId);
  return Object.fromEntries(Object.entries(run?.states ?? {}).map(([id, state]) => [id, state.state]));
}

for (const [from, to, confirmed] of [
  ["alice", "cityhall", 1],
  ["alice", "bob", 0],
  ["cityhall", "alice", 0],
  ["bob", "cityhall", 1],
] as const) {
  test(`a delivery to @${to} switches from @${from} inside its own new tab`, async () => {
    const browser = installBrowser(from);
    const runner = makeRunner();
    await runner.start(job("draft-1", [xAccount(to)]));
    await runner.settled();
    assert.deepEqual(statesOf(await runner.getRuns(), "draft-1"), { [`acc-${to}`]: "draft-ready" });
    assert.deepEqual(browser.session, { active: to, confirmed, cancelled: 0 });
    assert.deepEqual(browser.opened, [100]);
    assert.match(text(browser.tabs.get(100)), new RegExp(`^${to}: filled`));
  });
}

test("an account missing from every menu stops the delivery, fills nothing and restores the login", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("stranger")]));
  await runner.settled();
  const state = runForDraft(await runner.getRuns(), "draft-1")?.states["acc-stranger"];
  assert.equal(state?.state === "stopped" && state.code, "account-mismatch");
  assert.equal(browser.session.active, "alice");
  assert.equal(browser.tabs.size, 0);
});

test("two accounts of one platform are both prepared in their own new tabs without waiting for publish", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("alice"), xAccount("cityhall")]));
  await runner.settled();
  assert.deepEqual(statesOf(await runner.getRuns(), "draft-1"), {
    "acc-alice": "draft-ready",
    "acc-cityhall": "draft-ready",
  });
  assert.deepEqual(browser.opened, [100, 101]);
  assert.match(text(browser.tabs.get(101)), /^cityhall: filled/);
  assert.equal(browser.session.active, "alice");
  assert.match(text(browser.tabs.get(100)), /^alice: filled/);

  await runner.focusTargetTab({ runId: "job-draft-1", targetId: "acc-cityhall" });
  assert.equal(browser.session.active, "cityhall");
  assert.match(text(browser.tabs.get(101)), /^cityhall: filled/);
  assert.deepEqual(browser.opened, [100, 101]);
});

test("a second draft is its own delivery and never reopens the first draft's failed tab", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("stranger")]));
  await runner.settled();
  const before = runForDraft(await runner.getRuns(), "draft-1");
  await runner.start(job("draft-2", [xAccount("alice")]));
  await runner.settled();
  const runs = await runner.getRuns();
  assert.equal(runs.length, 2);
  assert.deepEqual(runForDraft(runs, "draft-1")?.states, before?.states);
  assert.deepEqual(statesOf(runs, "draft-2"), { "acc-alice": "draft-ready" });
  assert.deepEqual(browser.opened, [100, 101]);
});

test("sending one unfinished draft again keeps what is published and drops unticked accounts", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("alice"), xAccount("cityhall"), xAccount("bob")]));
  await runner.settled();
  await runner.confirmTargetPublished(
    { runId: "job-draft-1", targetId: "acc-alice" },
    "https://x.com/alice/status/1",
  );
  await runner.settled();
  await runner.start(job("draft-1", [xAccount("alice"), xAccount("bob")], "job-again"));
  await runner.settled();
  const runs = await runner.getRuns();
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.job.jobId, "job-draft-1");
  assert.equal(statesOf(runs, "draft-1")["acc-alice"], "published");
  assert.equal(statesOf(runs, "draft-1")["acc-bob"], "draft-ready");
  assert.equal(browser.session.active, "bob");
});

test("retry closes the old tab and opens a new one", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("alice")]));
  await runner.settled();
  await runner.retryTarget({ runId: "job-draft-1", targetId: "acc-alice" });
  await runner.settled();
  assert.deepEqual([...browser.tabs.keys()], [101]);
  assert.deepEqual(statesOf(await runner.getRuns(), "draft-1"), { "acc-alice": "draft-ready" });
});

test("closing a draft tab marks it stopped and lets the next account start", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("alice"), xAccount("bob")]));
  await runner.settled();
  browser.tabs.delete(100);
  await runner.handleTabRemoved(100);
  await runner.settled();
  assert.deepEqual(statesOf(await runner.getRuns(), "draft-1"), {
    "acc-alice": "stopped",
    "acc-bob": "draft-ready",
  });
});

test("ending a delivery closes its tabs and clears it", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("alice"), xAccount("bob")]));
  await runner.settled();
  await runner.endRun("job-draft-1");
  await runner.settled();
  assert.deepEqual(await runner.getRuns(), []);
  assert.equal(browser.tabs.size, 0);
});

test("resetting a target before resending clears stale text and link relay while preserving the published receipt", () => {
  const original = job("story", [xAccount("alice"), xAccount("bob")]);
  const previous: ActiveDeliveryRun = {
    job: {
      ...original,
      overrides: { x: { mode: "customized", segments: [{ text: "old", media: [] }] } },
      canonicalSourceChannel: "substack",
    },
    startedAt: 1,
    states: {
      "acc-alice": { state: "published", publishedUrl: "https://x.com/alice/status/1" },
      "acc-bob": { state: "draft-ready", draftUrl: "https://x.com/compose/post", tabId: 100 },
    },
    receiptCount: 1,
  };
  const { runs, staleTabIds } = enqueueJob([previous], original, 2);
  assert.equal(runs[0]?.job.overrides?.x, undefined);
  assert.equal(runs[0]?.job.canonicalSourceChannel, undefined);
  assert.equal(runs[0]?.states["acc-alice"]?.state, "published");
  assert.deepEqual(staleTabIds, [100]);
});

test("per-account overrides only queue the X account waiting for a Substack link", () => {
  const source: DeliveryTarget = { id: "post", channel: "substack" };
  const original = job("story", [xAccount("alice"), xAccount("bob"), source]);
  const { runs } = enqueueJob([], {
    ...original,
    canonicalSourceChannel: "substack",
    overrides: { "acc-alice": { mode: "synced", appendCanonicalFrom: "substack" } },
  }, 1);
  assert.equal(nextFillable(runs)?.targetId, "acc-bob");
});

async function waitForLoadListener(browser: Browser): Promise<void> {
  for (let attempt = 0; attempt < 100 && !browser.listeners.size; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(browser.listeners.size, 1);
}

test("pause during a load retains the first prepared tab and blocks the rest until a new start", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  browser.loading.add(101);
  await runner.start(job("story", [xAccount("alice"), xAccount("cityhall"), xAccount("bob")]));
  await waitForLoadListener(browser);
  try {
    await runner.pauseRun("job-story");
    assert.equal(browser.listeners.size, 0);
    await runner.settled();
    const paused = await runner.getRuns();
    assert.equal(paused[0]?.paused, true);
    assert.equal(nextFillable(paused), undefined);
    assert.equal(paused[0]?.states["acc-alice"]?.state, "draft-ready");
    assert.deepEqual([...browser.tabs.keys()], [100]);
    assert.match(text(browser.tabs.get(100)), /^alice: filled/);
    assert.equal(browser.session.active, "alice");
    await runner.start(job("story", [xAccount("cityhall")], "resume"));
    await runner.settled();
    assert.deepEqual(statesOf(await runner.getRuns(), "story"), { "acc-cityhall": "draft-ready" });
    assert.deepEqual([...browser.tabs.keys()], [102]);
    assert.match(text(browser.tabs.get(102)), /^cityhall: filled/);
  } finally {
    for (const notify of browser.listeners) notify(101, { status: "complete" });
  }
});

for (const command of ["end", "skip", "close"] as const) {
  test(`${command} during a load releases the pending tab before another draft starts`, async () => {
    const browser = installBrowser("alice");
    const runner = makeRunner();
    browser.loading.add(100);
    await runner.start(job("story", [xAccount("bob")]));
    await waitForLoadListener(browser);
    try {
      if (command === "end") await runner.endRun("job-story");
      if (command === "skip") await runner.skipTarget({ runId: "job-story", targetId: "acc-bob" });
      if (command === "close") {
        browser.tabs.delete(100);
        await runner.handleTabRemoved(100);
      }
      assert.equal(browser.listeners.size, 0);
      await runner.start(job("new-story", [xAccount("alice")]));
      await runner.settled();
      assert.equal(browser.session.active, "alice");
      assert.deepEqual([...browser.tabs.keys()], [101]);
      assert.match(text(browser.tabs.get(101)), /^alice: filled/);
    } finally {
      for (const notify of browser.listeners) notify(100, { status: "complete" });
    }
  });
}

test("X restores the account after a manual switch even when its cached handle matches the requested account", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("story", [xAccount("alice")]));
  await runner.settled();
  const first = browser.tabs.get(100);
  assert.ok(first);
  browser.session.active = "bob";
  mountPage(first, browser.session, "https://x.com/compose/post");
  await runner.handleTabActivated(100);
  await runner.settled();
  assert.equal(browser.session.active, "alice");
  assert.match(text(first), /^alice: filled/);
  assert.equal((await runner.getRuns())[0]?.states["acc-alice"]?.state, "draft-ready");
});

test("two rapid X tab focuses finish on the last requested account and never replace its draft with the first", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("story", [xAccount("alice"), xAccount("cityhall")]));
  await runner.settled();
  await Promise.all([
    runner.focusTargetTab({ runId: "job-story", targetId: "acc-cityhall" }),
    runner.focusTargetTab({ runId: "job-story", targetId: "acc-alice" }),
  ]);
  await runner.settled();
  assert.equal(browser.session.active, "alice");
  assert.equal(browser.activated.at(-1), 100);
  assert.match(text(browser.tabs.get(100)), /^alice: filled/);
  assert.match(text(browser.tabs.get(101)), /^cityhall: filled/);
});

test("ending an in-flight X probe never blocks a different draft or lets a late callback activate an old account", async () => {
  let onStart = (): void => {};
  let release = (): void => {};
  const started = new Promise<void>((resolve) => { onStart = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const browser = installBrowser("alice", async (tabId) => {
    if (tabId !== 100) return;
    onStart();
    await held;
  });
  const runner = makeRunner();
  await runner.start(job("stale", [xAccount("cityhall")]));
  await started;
  await runner.endRun("job-stale");
  browser.loading.add(101);
  try {
    await runner.start(job("next", [xAccount("alice")]));
    await waitForLoadListener(browser);
  } finally {
    release();
    for (const notify of browser.listeners) notify(101, { status: "complete" });
  }
  await runner.settled();
  assert.deepEqual([...browser.tabs.keys()], [101]);
  assert.equal(browser.session.active, "alice");
  assert.match(text(browser.tabs.get(101)), /^alice: filled/);
});

for (const scenario of ["empty", "redirected", "other account", "loaded", "closed", "edited"] as const) {
  test(`X restores a saved article only with its own URL, editor and account (${scenario})`, async () => {
    const draftUrl = "https://x.com/compose/articles/edit/1234";
    const browser = installBrowser(scenario === "edited" ? "cityhall" : "alice", async (tabId) => {
      const page = browser.tabs.get(tabId);
      if (!page || page.location.href !== draftUrl || scenario === "empty") return;
      if (scenario === "redirected") page.happyDOM.setURL(draftUrl + "5");
      if (scenario === "other account") {
        browser.session.active = "bob";
        mountPage(page, browser.session, draftUrl);
      }
      if (page.document.querySelector('[data-article-part="body"]')) return;
      page.document.body.insertAdjacentHTML("beforeend",
        '<div data-article-part="header-start"><span>Saved</span></div>' +
        '<textarea data-article-part="title" placeholder="Add a title">Exact title</textarea>' +
        '<div data-article-part="body" data-lexical-editor="true" contenteditable="true"><p>Exact body</p></div>',
      );
      const body = page.document.querySelector('[data-article-part="body"]');
      if (body && scenario === "edited") body.textContent = "Extra paragraph by the writer";
    });
    await chrome.tabs.create({ url: draftUrl });
    if (scenario === "closed") await chrome.tabs.remove(100);
    const target: DeliveryTarget = { ...xAccount("cityhall"), channel: "x-article" };
    const saved: ActiveDeliveryRun = {
      job: {
        ...job("article", [target]),
        work: { kind: "article", title: "Exact title", plainText: "Exact body", cleanHtml: "<p>Exact body</p>", links: [], figures: [] },
      },
      startedAt: 1,
      states: { [target.id]: { state: "draft-ready", draftUrl, tabId: 100, activeHandle: "cityhall" } },
      receiptCount: 0,
    };
    const runner = new SequentialRunner({
      onReceipt: async () => ({ noteKey: "note", receiptCount: 1 }),
      loadRuns: async () => [saved],
    });
    const runs = await runner.focusTargetTab({ runId: saved.job.jobId, targetId: target.id });
    const state = runs[0]?.states[target.id];
    assert.equal(browser.session.active, scenario === "other account" ? "bob" : "cityhall");
    assert.equal(state?.state, scenario === "loaded" || scenario === "closed" ? "draft-ready" : "stopped");
    if (state?.state === "stopped") {
      assert.equal(state.code, scenario === "other account" ? "account-mismatch" : scenario === "edited" ? "save-pending" : "dom-changed");
      assert.equal(state.draftUrl, draftUrl);
    }
    if (scenario === "closed") {
      assert.equal(state?.state === "draft-ready" && state.tabId, 101);
      assert.equal(browser.tabs.get(101)?.location.href, draftUrl);
    }
    if (scenario === "edited") {
      assert.deepEqual(browser.opened, [100]);
      assert.match(browser.tabs.get(100)?.document.body.textContent ?? "", /Extra paragraph by the writer/);
    }
  });
}

for (const selection of ["focused", "recent active", "recent background"] as const) {
  test(`X session and account discovery prefer the ${selection} tab without opening a menu on a user draft`, async () => {
    const browser = installBrowser("alice");
    const draftUrl = "https://x.com/compose/post";
    await chrome.tabs.create({ url: draftUrl });
    browser.session.active = "bob";
    await chrome.tabs.create({ url: draftUrl });
    const active = selection !== "recent background";
    Object.defineProperties(chrome, {
      cookies: { value: { get: async () => ({ value: "signed-in" }) } },
      windows: { value: { getLastFocused: async () => ({ id: selection === "focused" ? 2 : 3 }) } },
    });
    Object.defineProperty(chrome.tabs, "query", { value: async () => [
      { id: 100, windowId: 1, active, lastAccessed: selection === "focused" ? 300 : 100, url: draftUrl },
      { id: 101, windowId: 2, active, lastAccessed: 200, url: draftUrl },
    ] });
    let clicks = 0;
    for (const win of browser.tabs.values()) {
      win.document.addEventListener("click", () => { clicks += 1; });
      const editor = win.document.querySelector('[data-testid="tweetTextarea_0"]');
      assert.ok(editor);
      editor.textContent = "Edited by the writer";
    }

    const runner = makeRunner();
    const sessions = await runner.probeSessions(["x", "x-article"]);
    const discovered = await runner.discoverPlatformAccounts("x");
    assert.deepEqual(sessions.map((session) => session.activeHandle), ["bob", "bob"]);
    assert.equal(discovered.accounts.find((account) => account.isActive)?.handle, "bob");
    assert.equal(clicks, 0);
    assert.deepEqual(browser.opened, [100, 101]);
    if (selection === "focused") {
      const explicit = await runner.discoverPlatformAccounts("x", true);
      assert.equal(explicit.accounts.find((account) => account.isActive)?.handle, "bob");
      assert.ok(explicit.accounts.some((account) => account.handle === "alice"));
      assert.deepEqual(browser.opened, [100, 101, 102]);
      assert.deepEqual([...browser.tabs.keys()], [100, 101]);
      assert.equal(clicks, 0);
    }
    for (const win of browser.tabs.values()) assert.equal(text(win), "Edited by the writer");
  });
}

test("X discovery never falls back to an old profile when a focused tab is blank or its login expires", async () => {
  const browser = installBrowser("alice");
  const url = "https://x.com/home";
  await chrome.tabs.create({ url });
  browser.session.active = "bob";
  await chrome.tabs.create({ url });
  let signedIn = true;
  Object.defineProperty(chrome, "cookies", { value: { get: async () => signedIn ? { value: "signed-in" } : null } });
  Object.defineProperty(chrome.tabs, "query", { value: async () => [
    { id: 100, active: false, lastAccessed: 300, url },
    { id: 101, active: true, lastAccessed: 100, url },
  ] });
  const runner = makeRunner();
  const current = browser.tabs.get(101);
  assert.ok(current);
  assert.equal((await runner.probeSessions(["x"]))[0]?.activeHandle, "bob");
  current.document.body.replaceChildren();
  assert.equal((await runner.probeSessions(["x"]))[0]?.activeHandle, undefined);
  assert.deepEqual((await runner.discoverPlatformAccounts("x")).accounts, []);
  mountPage(current, browser.session, url);
  signedIn = false;
  assert.deepEqual(await runner.discoverPlatformAccounts("x"), { signedIn: false, accounts: [] });
});

for (const channel of ["x", "x-long"] as const) {
  for (const scenario of ["empty", "missing", "edited", "edited dialog", "other account", "redirected"] as const) {
    test(`same-account focus checks the ${channel} composer without changing the page (${scenario})`, async () => {
      const browser = installBrowser("alice");
      const runner = makeRunner();
      const target = { ...xAccount("alice"), channel };
      await runner.start(job("story", [target]));
      await runner.settled();
      const page = browser.tabs.get(100);
      assert.ok(page);
      assert.equal((await runner.getRuns())[0]?.states[target.id]?.state, "draft-ready");
      mountPage(page, browser.session, "https://x.com/compose/post");
      const editor = page.document.querySelector('[data-testid="tweetTextarea_0"]');
      assert.ok(editor);
      if (scenario === "missing") editor.remove();
      if (scenario === "edited") editor.textContent = "My last-minute edit";
      if (scenario === "edited dialog") {
        page.document.body.insertAdjacentHTML("beforeend",
          '<div role="dialog"><img alt="@alice"><textarea>Edited post</textarea></div>',
        );
      }
      if (scenario === "other account") {
        page.document.body.insertAdjacentHTML("beforeend",
          '<div role="dialog"><img alt="@bob"><textarea>Another post</textarea></div>',
        );
      }
      if (scenario === "redirected") {
        page.happyDOM.setURL("https://x.com/home");
        editor.textContent = "A different post";
      }
      const markup = page.document.body.innerHTML;
      const runs = await runner.focusTargetTab({ runId: "job-story", targetId: target.id });
      const state = runs[0]?.states[target.id];
      assert.equal(state?.state, scenario.startsWith("edited") ? "draft-ready" : "stopped");
      if (state?.state === "stopped") {
        assert.equal(state.code, scenario === "other account" ? "account-mismatch" : "dom-changed");
        assert.equal(state.tabId, 100);
      }
      assert.equal(page.document.body.innerHTML, markup);
      assert.deepEqual(browser.opened, [100]);
      assert.equal(browser.session.active, "alice");
    });
  }
}

test("three X accounts keep their exact individual drafts across repeated switches", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  const messages = [
    ["alice", "Our first note on sleep and memory."],
    ["bob", "Join the morning reading group."],
    ["cityhall", "Community update for the next gathering."],
  ] as const;
  const targets = messages.map(([handle]) => xAccount(handle));
  const overrides = Object.fromEntries(messages.map(([handle, text]) => [
    xAccount(handle).id, { mode: "customized" as const, segments: [{ text, media: [] }] },
  ]));
  await runner.start({ ...job("story", targets), overrides });
  await runner.settled();
  const assertDrafts = async (active: string): Promise<void> => {
    const runs = await runner.getRuns();
    assert.equal(browser.session.active, active);
    assert.deepEqual(browser.opened, [100, 101, 102]);
    for (const [index, [handle, message]] of messages.entries()) {
      const state = runs[0]?.states[xAccount(handle).id];
      assert.equal(state?.state, "draft-ready");
      assert.ok(state.tabId !== undefined);
      assert.equal(state.tabId, 100 + index);
      assert.equal(text(browser.tabs.get(state.tabId)), `${handle}: filled ${message}`);
    }
  };
  await assertDrafts("alice");
  for (const handle of ["bob", "cityhall", "bob", "alice", "cityhall", "alice"]) {
    await runner.focusTargetTab({ runId: "job-story", targetId: xAccount(handle).id });
    await assertDrafts(handle);
  }
});

test("selecting another ready X account changes the action target until it is finished", () => {
  const jobData = job("story", [xAccount("alice"), xAccount("bob")]);
  const run = enqueueJob([], jobData, 1000).runs[0];
  assert.ok(run);
  const picked = { runId: "job-story", targetId: "acc-bob" };
  const ready: ActiveDeliveryRun = {
    ...run, states: {
      "acc-alice": { state: "draft-ready", tabId: 100, draftUrl: "https://x.com/compose/post" },
      "acc-bob": { state: "draft-ready", tabId: 101, draftUrl: "https://x.com/compose/post" },
    },
  };
  assert.equal(currentTarget(ready, picked)?.id, "acc-bob");
  assert.equal(currentTarget(ready, { ...picked, runId: "other" })?.id, "acc-alice");
  assert.equal(currentTarget({ ...ready, states: { ...ready.states, "acc-bob": { state: "skipped" } } }, picked)?.id, "acc-alice");
});

for (const target of ["alice", "cityhall"]) {
  test("X restores a delegate when selecting its owner en route to " + target, async () => {
    const browser = installBrowser("bob");
    browser.session.restoreDelegate = true;
    const runner = makeRunner();
    await runner.start(job("restored", [xAccount(target)]));
    await runner.settled();
    assert.equal(browser.session.active, target);
    assert.equal(statesOf(await runner.getRuns(), "restored")["acc-" + target], "draft-ready");
    assert.ok(text(browser.tabs.get(100)).startsWith(target + ": filled"));
  });
}

test("X never infers publication from old timeline links or unrelated navigation", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("story", [xAccount("alice")]));
  await runner.settled();
  const win = browser.tabs.get(100);
  assert.ok(win);
  win.happyDOM.setURL("https://x.com/home");
  win.document.body.innerHTML = '<main><article><a href="/alice/status/123">old</a></article></main>';
  await runner.handleTabUpdated(100, win.location.href);
  const ref = { runId: "job-story", targetId: "acc-alice" };
  await runner.confirmTargetPublished(ref);
  assert.equal(statesOf(await runner.getRuns(), "story")["acc-alice"], "draft-ready");
  await runner.handleTabUpdated(100, "https://x.com/alice/status/123");
  assert.equal(statesOf(await runner.getRuns(), "story")["acc-alice"], "draft-ready");
});

test("X leaves a manually edited delegated draft intact when returning from a personal account", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("story", [xAccount("alice"), xAccount("cityhall")]));
  await runner.settled();
  assert.equal(browser.session.active, "alice");
  const page = browser.tabs.get(101);
  assert.ok(page);
  const editor = page.document.querySelector('[data-testid="tweetTextarea_0"]');
  assert.ok(editor);
  editor.textContent = "Manual edit in X";
  await runner.focusTargetTab({ runId: "job-story", targetId: "acc-cityhall" });
  assert.equal(text(page), "Manual edit in X");
  assert.equal(statesOf(await runner.getRuns(), "story")["acc-cityhall"], "stopped");
});

test("the confirmed receipt summarizes the selected account's edited text", async () => {
  installBrowser("alice");
  let excerpt = "";
  const runner = new SequentialRunner({
    onReceipt: async (receipt) => {
      excerpt = receipt.excerpt ?? "";
      return { noteKey: "note", receiptCount: 1 };
    },
  });
  await runner.start({
    ...job("story", [xAccount("alice")]),
    overrides: { "acc-alice": { mode: "customized", segments: [{ text: "Edited for this account", media: [] }] } },
  });
  await runner.settled();
  await runner.confirmTargetPublished({ runId: "job-story", targetId: "acc-alice" }, "https://x.com/alice/status/321");
  assert.equal(excerpt, "Edited for this account");
});

test("locked accounts switch, reopen and retry with only their own edition, including after a restart", async () => {
  const browser = installBrowser("alice");
  const messages = [["alice", "es", "La mesa redonda."], ["bob", "en", "The round table."]] as const;
  const targets = messages.map(([handle, lang, body]) => ({
    ...xAccount(handle),
    edition: {
      draftId: "draft-" + lang, lang, revision: 7,
      work: {
        kind: "article" as const, title: lang, plainText: body, cleanHtml: "<p>" + body + "</p>", links: [], figures: [],
        shortSegments: [{ text: String(body), media: [] }],
      },
    },
  }));
  const seen: string[] = [];
  let saved: readonly ActiveDeliveryRun[] = [];
  const runner = new SequentialRunner({
    saveRuns: async (runs) => { saved = structuredClone(runs); },
    captureInspection: async (input) => { seen.push(input.draftId); return undefined; },
    onReceipt: async () => { throw new Error("Unexpected receipt"); },
  });
  const task = runner.start(job("story", targets));
  targets[0]!.edition.work.shortSegments[0]!.text = "A later edit in Studio";
  await task;
  await runner.settled();
  assert.deepEqual(seen.slice(0, 2), ["draft-es", "draft-en"]);
  const restored = new SequentialRunner({
    loadRuns: async () => saved,
    onReceipt: async () => { throw new Error("Unexpected receipt"); },
  });
  for (const [handle] of messages.toReversed()) {
    const ref = { runId: "job-story", targetId: xAccount(handle).id };
    await restored.retryTarget(ref, { ignoreExpectedHandle: true, nextChannel: "medium" });
    await restored.focusTargetTab(ref);
    assert.equal(browser.session.active, handle);
    assert.deepEqual(browser.opened, [100, 101]);
    for (const [index, [owner, , body]] of messages.entries()) {
      assert.equal(text(browser.tabs.get(index + 100)), owner + ": filled " + body);
      assert.equal((await restored.getRuns())[0]?.states[xAccount(owner).id]?.state, "draft-ready");
    }
  }
});

test("locked X articles verify their own language and images after writing, closing and reopening", async () => {
  const rows = [
    ["alice", "es", "La plaza", "Una silla libre"],
    ["bob", "en", "The square", "An empty chair"],
  ] as const;
  const browser = installBrowser("alice", async (id) => {
    const win = browser.tabs.get(id);
    if (win && !win.document.querySelector("main")) articles.mount(win, win.location.href);
  });
  const articles = createArticleFixture(browser.session);
  const targets = rows.map(([handle, lang, title, plainText]): DeliveryTarget => ({
    ...xAccount(handle), channel: "x-article",
    edition: {
      draftId: "story-" + lang, lang, revision: 1,
      work: {
        kind: "article", title, subtitle: lang + " subtitle", lead: lang + " lead",
        plainText, cleanHtml: "<p>" + plainText + "</p>", links: [],
        figures: ["photo", "slide"].map((name) => ({
          blockIndex: 0, caption: lang + " " + name,
          asset: {
            cid: name + "-" + lang, name: name + "-" + lang + ".png", mime: "image/png", size: 1,
            source: { kind: "inline", bytes: Uint8Array.of(lang.charCodeAt(0)) },
          },
        })),
      },
    },
  }));
  const runner = new SequentialRunner({ onReceipt: async () => { throw new Error("Unexpected receipt"); } });
  await runner.start({ ...job("story", targets), directXArticles: true });
  await runner.settled();
  const saved: ActiveDeliveryRun | undefined = (await runner.getRuns())[0];
  assert.ok(saved);
  const urls = new Map<string, string>();
  for (const target of targets) {
    const state: ActiveDeliveryRun["states"][string] | undefined = saved.states[target.id];
    assert.equal(state?.state, "draft-ready", JSON.stringify(state));
    urls.set(target.id, state.draftUrl);
    assert.ok(state.tabId !== undefined);
    await chrome.tabs.remove(state.tabId);
    await runner.handleTabRemoved(state.tabId);
  }
  assert.equal(new Set(urls.values()).size, 2);
  for (const [handle, lang, title, body] of rows.toReversed()) {
    const targetId = xAccount(handle).id;
    const runs = await runner.focusTargetTab({ runId: saved.job.jobId, targetId });
    const state = runs[0]?.states[targetId];
    assert.equal(state?.state, "draft-ready", JSON.stringify(state));
    assert.equal(browser.session.active, handle);
    assert.ok(state.tabId !== undefined);
    const win = browser.tabs.get(state.tabId);
    assert.ok(win);
    assert.equal(win.location.href, urls.get(targetId));
    assert.equal(win.document.querySelector("textarea")?.value, title);
    const editor = win.document.querySelector('[data-article-part="body"]');
    assert.ok(editor);
    assert.deepEqual(Array.from(editor.querySelectorAll("p"), (p) => p.textContent),
      [lang + " subtitle", lang + " lead", body]);
    assert.deepEqual(Array.from(editor.querySelectorAll("img"), (img) => img.src.split("/").pop()),
      ["photo-" + lang + ".png", "slide-" + lang + ".png"]);
    assert.deepEqual(Array.from(editor.querySelectorAll("textarea"), (caption) => caption.value),
      [lang + " photo", lang + " slide"]);
  }
  assert.deepEqual(articles.violations, []);
});

test("a tab-local X delegate switches again for independent readback and reopens the exact saved article", async () => {
  const home = "https://x.com/home";
  const list = "https://x.com/compose/articles";
  const visits: string[] = [];
  const loaded = new Set<number>();
  let savedUrl = "";
  let writes = 0;
  const browser = installBrowser("alice", async (tabId) => {
    const win = browser.tabs.get(tabId);
    assert.ok(win);
    if (!loaded.has(tabId)) {
      assert.equal(win.location.href, home);
      loaded.add(tabId);
      browser.session.active = "alice";
      mountPage(win, browser.session, home);
    }
    const doc = win.document;
    if (win.location.pathname.startsWith("/compose/articles/edit/") && !savedUrl) savedUrl = win.location.href;
    if (win.location.href !== home || doc.querySelector("nav")) return;
    const addLink = (parent: NonNullable<ReturnType<typeof doc.querySelector>>, href: string) => {
      const a = doc.createElement("a");
      a.href = href;
      a.style.visibility = "visible";
      a.getBoundingClientRect = () => new win.DOMRect(0, 0, 120, 40);
      a.addEventListener("click", (e) => {
        e.preventDefault();
        assert.equal(browser.session.active, "cityhall");
        visits.push(href);
        mountPage(win, browser.session, href);
        articles.mount(win, href);
        if (href !== list) return;
        const main = doc.querySelector("main");
        assert.ok(main);
        main.querySelector("button")?.addEventListener("click", () => { writes++; });
        if (savedUrl) {
          addLink(main, savedUrl + "0");
          addLink(main, savedUrl);
        }
      });
      parent.append(a);
    };
    const nav = doc.createElement("nav");
    doc.body.append(nav);
    addLink(nav, list);
  });
  const articles = createArticleFixture(browser.session);
  const target: DeliveryTarget = {
    ...xAccount("cityhall"), channel: "x-article", xDelegated: true,
    edition: {
      draftId: "draft-ja", lang: "ja", revision: 1,
      work: { kind: "article", title: "円卓", plainText: "空いた椅子", cleanHtml: "<p>空いた椅子</p>", links: [], figures: [] },
    },
  };
  const runner = makeRunner();
  await runner.start({ ...job("delegate", [target]), directXArticles: true });
  await runner.settled();
  const state = (await runner.getRuns())[0]?.states[target.id];
  assert.equal(state?.state, "draft-ready", JSON.stringify(state));
  assert.equal(state.draftUrl, savedUrl);
  assert.ok(state.tabId !== undefined);
  await chrome.tabs.remove(state.tabId);
  await runner.handleTabRemoved(state.tabId);
  const run = await runner.focusTargetTab({ runId: "job-delegate", targetId: target.id });
  const reopened = run[0]?.states[target.id];
  assert.equal(reopened?.state, "draft-ready", JSON.stringify(reopened));
  assert.equal(reopened.draftUrl, savedUrl);
  assert.deepEqual(visits, [list, list, savedUrl, list, savedUrl]);
  assert.equal(writes, 1);
  assert.deepEqual(articles.violations, []);
});

test("delegated navigation never uses a similar ID, a create action or a cross-site link", () => {
  const list = "https://x.com/compose/articles";
  const win = new Window({ url: list });
  const wanted = list + "/edit/42";
  win.document.body.innerHTML = '<main><a href="/compose/articles/edit/421">a</a>' +
    '<a href="/compose/articles/edit/42?action=create">b</a><a href="https://example.com/compose/articles/edit/42">c</a>' +
    '<a href="/compose/articles/edit/42" target="_blank">d</a><a hidden href="/compose/articles/edit/42">e</a></main>';
  const clicks: string[] = [];
  for (const link of win.document.querySelectorAll("a")) {
    link.style.visibility = "visible";
    link.getBoundingClientRect = () => new win.DOMRect(0, 0, 100, 20);
    link.addEventListener("click", (e) => { e.preventDefault(); clicks.push(link.href); });
  }
  assert.equal(evaluateInPage(win, followArticleLink.toString(), [wanted]), "waiting");
  assert.equal(evaluateInPage(win, followArticleLink.toString(), [list + "?action=create"]), "blocked");
  assert.deepEqual(clicks, []);
});

test("two locked publications retain their own article introduction when the second editor has no subtitle field", async () => {
  const browser = installBrowser("alice", async (tabId) => {
    const win = browser.tabs.get(tabId);
    if (!win || win.document.getElementById("post-title")) return;
    win.document.body.innerHTML = '<textarea id="post-title"></textarea>' +
      (tabId === 100 ? '<textarea id="post-subtitle"></textarea>' : "") +
      '<div class="ProseMirror" contenteditable="true"></div>';
    const editor = win.document.querySelector(".ProseMirror");
    assert.ok(editor);
    editor.addEventListener("paste", (event) => {
      if (event instanceof win.ClipboardEvent) editor.innerHTML = event.clipboardData?.getData("text/html") ?? "";
    });
  });
  const targets = ["en", "es"].map((lang): DeliveryTarget => ({
    id: "pub-" + lang, channel: "substack", expectedHandle: "editor", destinationSubtarget: "pub-" + lang,
    edition: {
      draftId: "draft-" + lang, lang, revision: 3,
      work: {
        kind: "article", title: lang + " title", subtitle: lang + " subtitle", lead: lang + " lead",
        cleanHtml: "<p>" + lang + " body</p>", plainText: lang + " body", links: [], figures: [],
      },
    },
  }));
  const runner = makeRunner();
  await runner.start(job("news", targets));
  await runner.settled();
  for (const [index, lang] of ["en", "es"].entries()) {
    const targetId = "pub-" + lang;
    await runner.focusTargetTab({ runId: "job-news", targetId });
    const state = (await runner.getRuns())[0]?.states[targetId];
    assert.equal(state?.state, "draft-ready", JSON.stringify(state));
    const win = browser.tabs.get(100 + index);
    assert.equal(win?.location.hostname, targetId + ".substack.com");
    assert.equal(win?.document.querySelector("textarea")?.value, lang + " title");
    if (index === 0) {
      assert.ok(win);
      const subtitle = win.document.getElementById("post-subtitle");
      assert.ok(subtitle instanceof win.HTMLTextAreaElement);
      assert.equal(subtitle.value, lang + " subtitle");
    }
    const paragraphs = Array.from(win?.document.querySelectorAll(".ProseMirror p") ?? [], (p) => p.textContent);
    assert.deepEqual(paragraphs, [...(index ? [lang + " subtitle"] : []), lang + " lead", lang + " body"]);
  }
  assert.deepEqual(browser.opened, [100, 101]);
});
