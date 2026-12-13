import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import type { DeliveryTarget, PublishJob } from "../src/contracts/composer.ts";
import type { ActiveDeliveryRun } from "../src/contracts/messages.ts";
import { runForDraft } from "../src/core/delivery-run.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { evaluateInPage, mountPage, type Session } from "./x-page-fixture.ts";

interface Browser {
  readonly session: Session;
  readonly tabs: Map<number, Window>;
  readonly opened: number[];
}

function text(win: Window | undefined): string {
  return win?.document.querySelector('[data-testid="tweetTextarea_0"]')?.textContent ?? "";
}

function installBrowser(active: string): Browser {
  const session: Session = { active, confirmed: 0, cancelled: 0 };
  const tabs = new Map<number, Window>();
  const opened: number[] = [];
  const view = (id: number) => {
    const win = tabs.get(id);
    if (!win) throw new Error("No such tab.");
    return { id, windowId: 1, status: "complete", url: win.location.href };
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
        update: async (id: number, props: { readonly url?: string }) => {
          const win = tabs.get(id);
          if (win && props.url) mountPage(win, session, props.url);
          return view(id);
        },
        remove: async (id: number) => {
          tabs.delete(id);
        },
        group: async () => 1,
        onUpdated: { addListener: () => {}, removeListener: () => {} },
      },
      tabGroups: { update: async () => undefined },
    },
  });
  return { session, tabs, opened };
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

test("two accounts of one platform go one after another, each in a new tab", async () => {
  const browser = installBrowser("alice");
  const runner = makeRunner();
  await runner.start(job("draft-1", [xAccount("alice"), xAccount("cityhall")]));
  await runner.settled();
  const waiting = runForDraft(await runner.getRuns(), "draft-1");
  assert.equal(waiting?.states["acc-alice"]?.state, "draft-ready");
  assert.deepEqual(waiting?.states["acc-cityhall"], {
    state: "queued",
    waitingOn: { reason: "account", channel: "x", handle: "alice" },
  });
  assert.equal(browser.session.active, "alice");

  await runner.confirmTargetPublished(
    { runId: "job-draft-1", targetId: "acc-alice" },
    "https://x.com/alice/status/1",
  );
  await runner.settled();
  assert.deepEqual(statesOf(await runner.getRuns(), "draft-1"), {
    "acc-alice": "published",
    "acc-cityhall": "draft-ready",
  });
  assert.equal(browser.session.active, "cityhall");
  assert.deepEqual(browser.opened, [100, 101]);
  assert.match(text(browser.tabs.get(101)), /^cityhall: filled/);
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
