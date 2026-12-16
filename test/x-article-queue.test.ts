import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ComposerAdapter, ComposerContext, DeliveryTarget, PublishJob } from "../src/contracts/composer.ts";
import type { ActiveDeliveryRun } from "../src/contracts/messages.ts";
import { AdapterStopError, getComposerAdapter } from "../src/adapters/registry.ts";
import { currentTarget, enqueueJob, nextFillable, pauseDelivery, withWaitReasons } from "../src/core/delivery-run.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { progressText, waitText } from "../src/ui/delivery-text.ts";
import { formatMessage } from "../src/ui/i18n.ts";

const url = "https://x.com/compose/articles/edit/1234";
const ready = { state: "draft-ready", draftUrl: url, activeHandle: "alice", tabId: 1 } as const;
const pending = { state: "stopped", code: "save-pending", detail: "Save failed", draftUrl: url, tabId: 1 } as const;
const job: PublishJob = {
  jobId: "run",
  draftId: "article",
  origin: "extension",
  cityHost: "example.com",
  authorDid: "did:zu:alice",
  entityId: "me",
  sourceRevision: 1,
  contentCid: "same-length",
  work: { kind: "article", title: "Draft", cleanHtml: "<p>Notes</p>", plainText: "Notes", figures: [], links: [] },
  targets: ["alice", "cityhall", "bob"].map((id) => ({ id, channel: "x-article", expectedHandle: "@" + id })),
};
const first = { runId: job.jobId, targetId: "alice" };
const queued = { state: "queued" } as const;
const sample: ActiveDeliveryRun = {
  job,
  startedAt: 1,
  receiptCount: 0,
  states: { alice: ready, cityhall: { state: "running", uploaded: 3, total: 10, tabId: 2 }, bob: queued },
};
const onReceipt = async () => ({ noteKey: "note", receiptCount: 1 });

function hasSwitch(adapter?: ComposerAdapter): adapter is ComposerAdapter & Required<Pick<ComposerAdapter, "switchAccount">> {
  return typeof adapter?.switchAccount === "function";
}

function articleBrowser(t: TestContext) {
  const adapter = getComposerAdapter("x-article");
  assert.ok(hasSwitch(adapter));
  const tabs = new Map<number, string>();
  const navigations: string[] = [];
  let next = 1;
  const identity = { current: "alice", editor: "" };
  const tab = (id: number) => {
    const page = tabs.get(id);
    if (!page) throw new Error("Missing tab");
    return { id, status: "complete", url: page, active: true };
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      tabs: {
        create: async ({ url }: { url: string }) => {
          const id = next++;
          tabs.set(id, url);
          navigations.push(url);
          return tab(id);
        },
        update: async (id: number, props: { url?: string }) => {
          if (props.url) {
            tabs.set(id, props.url);
            navigations.push(props.url);
          }
          return tab(id);
        },
        get: async (id: number) => tab(id),
        remove: async (id: number) => tabs.delete(id),
        group: async () => 1,
        query: async () => [...tabs.keys()].map(tab),
        onUpdated: { addListener() {}, removeListener() {} },
      },
      tabGroups: { update: async () => {} },
      cookies: { get: async () => ({ value: "fixture" }) },
      scripting: {
        executeScript: async ({ target }: { target: { tabId: number } }) => {
          const editor = tabs.get(target.tabId)?.includes("/compose/articles");
          return [{ result: (editor && identity.editor) || identity.current }];
        },
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "chrome", original);
    else Reflect.deleteProperty(globalThis, "chrome");
  });
  const switches = t.mock.method(adapter, "switchAccount", async (id: number, handle: string) => {
    assert.equal(tabs.get(id), "https://x.com/home");
    identity.current = handle;
    return true;
  });
  const fill = (impl: (ctx: ComposerContext) => Promise<{ draftUrl: string; activeHandle: string }>) =>
    t.mock.method(adapter, "fillDraft", impl);
  return { tabs, navigations, identity, fill, switches };
}

test("a prior article shows its actual progress to every waiting account, including the same login", () => {
  const other = { ...job, jobId: "next", draftId: "next" };
  const runs = enqueueJob([sample], other, 2).runs;
  assert.equal(currentTarget(sample)?.id, "cityhall");
  for (const target of job.targets) {
    const state = runs[1]?.states[target.id];
    assert.equal(state?.state, "queued");
    assert.equal(state.waitingOn?.reason, "other-draft");
    assert.equal(state.waitingOn?.handle, "cityhall");
    assert.equal(state.waitingOn?.uploaded, 3);
    assert.equal(state.waitingOn?.total, 10);
    assert.match(waitText(state.waitingOn, formatMessage.bind(null, "zh-Hans")), /@cityhall.*3\/10/);
  }
  assert.equal(nextFillable(runs), undefined);
  const target = job.targets[1];
  assert.ok(target);
  const t = formatMessage.bind(null, "en");
  assert.equal(waitText(undefined, t), t("dist.statusQueued"));
  assert.equal(progressText(target, { state: "running", total: 10, uploaded: 9 }, t), t("dist.checkingSave"));
});

test("restarting an identical article preserves saved URLs, but changed content, accounts and scopes cannot reuse them", () => {
  const previous = pauseDelivery([sample], job.jobId);
  const unchanged = enqueueJob(previous, { ...job, contentCid: "new-click", jobId: "again" }, 3);
  assert.deepEqual(unchanged.runs[0]?.states.alice, ready);
  assert.deepEqual(unchanged.staleTabIds, []);
  assert.equal(unchanged.runs[0]?.paused, false);
  assert.equal(nextFillable(unchanged.runs)?.targetId, "cityhall");
  assert.ok(job.work.kind === "article");
  for (const changed of [
    { work: { ...job.work, title: "Other" } },
    { work: { ...job.work, cleanHtml: "<p>Other</p>" } },
    { overrides: { alice: { mode: "customized" as const, title: "Other" } } },
    { targets: job.targets.map((item) => item.id === "alice" ? { ...item, expectedHandle: "@other" } : item) },
    { authorDid: "did:zu:other" }, { entityId: "other" }, { cityHost: "other.example.com" }, { sourceRevision: 2 },
  ]) {
    const last = enqueueJob(previous, { ...job, jobId: "again", ...changed }, 4).runs.at(-1);
    assert.equal(last?.states.alice?.state, "queued");
    assert.equal(last.states.alice.draftUrl, undefined);
  }
});

test("restoring a service worker processes unstarted targets and leaves paused, inaccessible and interrupted work alone", async (t) => {
  const browser = articleBrowser(t);
  const fill = browser.fill(async (ctx) => ({ draftUrl: url, activeHandle: ctx.target.id }));
  const single = (name: string): ActiveDeliveryRun => ({
    ...sample,
    job: { ...job, jobId: name, draftId: name, targets: job.targets.slice(0, 1) },
    states: { alice: queued },
  });
  const saved = [
    { ...single("paused"), paused: true },
    single("inaccessible"),
    { ...single("interrupted"), states: { alice: { state: "running" as const, uploaded: 0, total: 1 } } },
    single("active"),
  ];
  const runner = new SequentialRunner({ onReceipt, loadRuns: async () => saved, canRun: async (task) => task.jobId !== "inaccessible" });
  await runner.getRuns();
  await runner.settled();
  const runs = await runner.getRuns();
  assert.equal(fill.mock.callCount(), 1);
  assert.equal(fill.mock.calls[0]?.arguments[0].job.jobId, "active");
  assert.equal(runs[0]?.paused, true);
  assert.equal(runs[1]?.paused, true);
  assert.equal(runs[2]?.states.alice?.state, "stopped");
  assert.equal(runs[3]?.states.alice?.state, "draft-ready");
});

test("a save error prevents all further X activity, including automatic and explicit restore", async (t) => {
  const browser = articleBrowser(t);
  const writes: string[] = [];
  browser.fill(async (ctx) => {
    const handle = ctx.target.id;
    const edit = handle === "alice" ? url : url + "5";
    writes.push(handle);
    browser.tabs.set(ctx.tabId, edit);
    ctx.onArticleOpened?.(edit);
    ctx.reportProgress(9, 10);
    if (handle === "cityhall") throw new AdapterStopError("Images missing", "save-pending");
    return { draftUrl: edit, activeHandle: handle };
  });
  const runner = new SequentialRunner({ onReceipt });
  await runner.start(job);
  await runner.settled();
  await runner.focusTargetTab(first);
  const run = (await runner.getRuns())[0];
  assert.ok(run);
  assert.deepEqual(writes, ["alice", "cityhall"]);
  assert.equal(browser.identity.current, "cityhall");
  assert.equal(browser.switches.mock.callCount(), 1);
  assert.equal(currentTarget(run)?.id, "cityhall");
  assert.equal(run.states.cityhall?.state, "stopped");
  assert.equal(run.states.cityhall.code, "save-pending");
  assert.equal(run.states.cityhall.draftUrl, url + "5");
  assert.equal(run.states.bob?.state, "queued");
  assert.equal(run.states.bob.waitingOn?.reason, "save-pending");
  assert.equal(nextFillable(withWaitReasons([run])), undefined);
});

test("a retry uses the same suspended article without navigating away or removing the expected account", async (t) => {
  const browser = articleBrowser(t);
  await chrome.tabs.create({ url });
  const task = { ...job, targets: job.targets.slice(0, 1) };
  const previous = { ...sample, job: task, states: { alice: pending } };
  const fill = browser.fill(async () => ({ draftUrl: url, activeHandle: "alice" }));
  const runner = new SequentialRunner({ onReceipt, loadRuns: async () => [previous] });
  await runner.retryTarget(first, { ignoreExpectedHandle: true });
  await runner.settled();
  assert.equal(fill.mock.callCount(), 1);
  const ctx = fill.mock.calls[0]?.arguments[0];
  assert.equal(ctx?.target.expectedHandle, "@alice");
  assert.equal(ctx?.resumeArticleUrl, url);
  assert.equal(ctx?.tabId, 1);
  assert.equal(browser.tabs.get(1), url);
  assert.equal(browser.tabs.size, 1);
  assert.deepEqual(browser.navigations, [url, "https://x.com/home"]);
});

test("closed verified article keeps its identity and edit URL on close and worker restart", async (t) => {
  const browser = articleBrowser(t);
  await chrome.tabs.create({ url });
  const previous = { ...sample, job: { ...job, targets: job.targets.slice(0, 1) }, states: { alice: ready } };
  const runner = new SequentialRunner({ onReceipt, loadRuns: async () => [previous] });
  await runner.getRuns();
  browser.tabs.delete(1);
  await runner.handleTabRemoved(1);
  const closed = await runner.getRuns();
  const restored = new SequentialRunner({ onReceipt, loadRuns: async () => [previous] });
  for (const runs of [closed, await restored.getRuns()]) {
    const state = runs[0]?.states.alice;
    assert.equal(state?.state, "draft-ready");
    assert.equal(state.tabId, undefined);
    assert.equal(state.draftUrl, url);
    assert.equal(state.activeHandle, "alice");
  }
});

test("paused or interrupted saves survive a restart and retry only the bound article after an identity check", async (t) => {
  const browser = articleBrowser(t);
  const single = { ...job, targets: job.targets.slice(0, 1) };
  const calls: ComposerContext[] = [];
  let checkpoint: readonly ActiveDeliveryRun[] = [];
  let opened: () => void = () => {};
  const reported = new Promise<void>((resolve) => { opened = resolve; });
  browser.fill(async (ctx) => {
    calls.push(ctx);
    if (calls.length === 1) {
      browser.tabs.set(ctx.tabId, url);
      ctx.onArticleOpened?.(url);
      ctx.reportProgress(1, 10);
      opened();
      await new Promise<void>((resolve) => ctx.signal?.addEventListener("abort", () => resolve()));
    }
    return { draftUrl: url, activeHandle: "alice" };
  });
  const runner = new SequentialRunner({ onReceipt, saveRuns: async (runs) => { checkpoint = runs; } });
  await runner.start(single);
  await reported;
  await new Promise<void>((resolve) => setImmediate(resolve));
  const interrupted = checkpoint;
  await runner.pauseRun(job.jobId);
  await runner.settled();
  const paused = (await runner.getRuns())[0]?.states.alice;
  assert.ok(paused && "draftUrl" in paused && paused.draftUrl === url);
  assert.equal(calls[0]?.signal?.aborted, true);
  browser.tabs.clear();
  browser.identity.current = "bob";
  const restored = new SequentialRunner({ onReceipt, loadRuns: async () => interrupted });
  const state = (await restored.getRuns())[0]?.states.alice;
  assert.equal(state?.state, "stopped");
  assert.equal(state.code, "save-pending");
  assert.equal(state.draftUrl, url);
  await restored.retryTarget(first);
  await restored.settled();
  assert.equal(calls[1]?.resumeArticleUrl, url);
  assert.equal(browser.navigations.at(-1), url);
  assert.equal(browser.identity.current, "alice");
});

test("missing or changed article identity cannot write even after a matching home page", async (t) => {
  const browser = articleBrowser(t);
  browser.identity.editor = "bob";
  const fill = browser.fill(async () => ({ draftUrl: url, activeHandle: "alice" }));
  const targets: readonly DeliveryTarget[] = [job.targets[0]!, { id: "unknown", channel: "x-article" }];
  const runner = new SequentialRunner({ onReceipt });
  await runner.start({ ...job, targets });
  await runner.settled();
  assert.equal(fill.mock.callCount(), 0);
  const states = (await runner.getRuns())[0]?.states;
  assert.equal(states?.alice?.state, "stopped");
  assert.equal(states.alice.code, "account-mismatch");
  assert.equal(states.unknown?.state, "stopped");
  assert.equal(states.unknown.code, "account-mismatch");
});

test("an old article still showing the original byline cannot resume under a different browser login", async (t) => {
  const browser = articleBrowser(t);
  await chrome.tabs.create({ url });
  browser.identity.current = "bob";
  browser.identity.editor = "alice";
  const previous = { ...sample, job: { ...job, targets: job.targets.slice(0, 1) }, states: { alice: pending } };
  const fill = browser.fill(async () => ({ draftUrl: url, activeHandle: "alice" }));
  const runner = new SequentialRunner({ onReceipt, loadRuns: async () => [previous] });
  await runner.retryTarget(first);
  await runner.settled();
  assert.equal(fill.mock.callCount(), 0);
  assert.equal(browser.switches.mock.callCount(), 0);
  assert.equal(browser.tabs.get(1), url);
  assert.equal(browser.tabs.size, 1);
  const state = (await runner.getRuns())[0]?.states.alice;
  assert.equal(state?.state, "stopped");
  assert.equal(state.draftUrl, url);
});

test("two accounts cannot claim the same X article", async (t) => {
  const browser = articleBrowser(t);
  const writes: string[] = [];
  browser.fill(async (ctx) => {
    browser.tabs.set(ctx.tabId, url);
    ctx.onArticleOpened?.(url);
    writes.push(ctx.target.id);
    return { draftUrl: url, activeHandle: ctx.target.id };
  });
  const runner = new SequentialRunner({ onReceipt });
  await runner.start(job);
  await runner.settled();
  const run = (await runner.getRuns())[0];
  assert.deepEqual(writes, ["alice"]);
  assert.equal(run?.states.alice?.state, "draft-ready");
  assert.equal(run.states.cityhall?.state, "stopped");
  assert.equal(run.states.cityhall.draftUrl, undefined);
  assert.equal(run.states.bob?.state, "queued");
});

test("X does not switch away when the extension failed to retain the article address", async (t) => {
  const browser = articleBrowser(t);
  const fill = browser.fill(async (ctx) => {
    const draftUrl = url + ctx.tabId;
    browser.tabs.set(ctx.tabId, draftUrl);
    ctx.onArticleOpened?.(draftUrl);
    return { draftUrl, activeHandle: ctx.target.id };
  });
  const runner = new SequentialRunner({ onReceipt, saveRuns: async () => { throw new Error("No storage space"); } });
  await runner.start(job);
  await runner.settled();
  const run = (await runner.getRuns())[0];
  assert.equal(fill.mock.callCount(), 1);
  assert.equal(browser.switches.mock.callCount(), 0);
  assert.equal(run?.states.alice?.state, "stopped");
  assert.equal(run.states.alice.code, "save-pending");
  assert.equal(run.states.alice.draftUrl, url + "1");
  assert.equal(run.states.cityhall?.state, "queued");
});

test("a paused interrupted article holds other X switches in the same session", () => {
  const paused = pauseDelivery([{ ...sample, states: {
    alice: { state: "running" as const, uploaded: 2, total: 4, draftUrl: url, tabId: 1 },
  } }], job.jobId);
  const other = { ...job, jobId: "second", draftId: "second" };
  const all = enqueueJob(paused, other, 1).runs;
  assert.equal(nextFillable(all), undefined);
  const state = all[1]?.states.bob;
  assert.equal(state?.state, "queued");
  assert.equal(state.waitingOn?.reason, "save-pending");
});

for (const check of ["canRun", "stillCurrent"] as const) {
  test("a stalled " + check + " cannot hold other X accounts or authorize a delayed automatic write", { timeout: 8000 }, async (t) => {
    const browser = articleBrowser(t);
    const writes: string[] = [];
    browser.fill(async (ctx) => {
      writes.push(ctx.target.id);
      return { draftUrl: url + ctx.tabId, activeHandle: ctx.target.id };
    });
    const automatic: PublishJob = { ...job, targets: job.targets.slice(0, 1), automatic: { tab: 99, rule: "bound" } };
    const manual: PublishJob = { ...job, jobId: "manual", draftId: "manual", targets: job.targets.slice(2) };
    let blocked = () => {};
    let grant = () => {};
    const checking = new Promise<void>((resolve) => { blocked = resolve; });
    const late = new Promise<boolean>((resolve) => { grant = () => resolve(true); });
    const authorize = async (task: PublishJob): Promise<boolean> => {
      if (!task.automatic) return true;
      blocked();
      return late;
    };
    const runner = new SequentialRunner({ onReceipt, canRun: async () => true, stillCurrent: async () => true, [check]: authorize });
    t.after(() => { grant(); });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await runner.start(automatic);
    await checking;
    await runner.start(manual);
    t.mock.timers.tick(600000);
    t.mock.timers.reset();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const beforeLateReply = await runner.getRuns();
    grant();
    await runner.settled();
    const [first, second] = await runner.getRuns();
    assert.equal(beforeLateReply[1]?.states.bob?.state, "running");
    assert.deepEqual(writes, ["bob"]);
    assert.equal(browser.switches.mock.callCount(), 1);
    if (check === "canRun") assert.equal(first?.paused, true);
    else assert.equal(first?.states.alice?.state, "stopped");
    assert.equal(second?.states.bob?.state, "draft-ready");
  });
}

test("a slow valid session check and a long X article upload can both finish", async (t) => {
  const browser = articleBrowser(t);
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"] });
  const runner = new SequentialRunner({
    onReceipt,
    canRun: () => new Promise((resolve) => setTimeout(() => resolve(true), 20000)),
  });
  browser.fill(async (ctx) => {
    await new Promise<void>((resolve) => setTimeout(resolve, 120000));
    ctx.signal?.throwIfAborted();
    return { draftUrl: url, activeHandle: "alice" };
  });
  await runner.start({ ...job, targets: job.targets.slice(0, 1) });
  for (let elapsed = 0; elapsed < 150000; elapsed += 1000) {
    t.mock.timers.tick(1000);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal((await runner.getRuns())[0]?.states.alice?.state, "draft-ready");
});
