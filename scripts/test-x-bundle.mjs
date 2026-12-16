import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { runInThisContext } from "node:vm";
import { setTimeout as wait } from "node:timers/promises";
import { Window } from "happy-dom";
import { evaluateInPage, mountPage } from "../test/x-page-fixture.ts";
import { createArticleFixture } from "./x-article-bundle.mjs";
const bundle = path.resolve(".output/chrome-mv3");
const js = fs.readFileSync(path.join(bundle, "background.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(bundle, "manifest.json")));
let attemptedFetch = 0;
globalThis.fetch = async () => {
  attemptedFetch++;
  throw Error("No network");
};
const event = () => {
  const listeners = new Set();
  return {
    listeners,
    addListener: (fn) => listeners.add(fn),
    removeListener: (fn) => listeners.delete(fn),
    fire: (...args) => [...listeners].map((fn) => fn(...args)),
  };
};
const memory = () => {
  const data = {};
  return {
    get: async () => structuredClone(data),
    set: async (items) => {
      Object.assign(data, structuredClone(items));
    },
  };
};
const session = { active: "alice", confirmed: 0, cancelled: 0, restoreDelegate: true };
const pictures = new Map(["alice", "bob", "cityhall"].map((handle, index) => {
  const size = [16, 48, 128][index];
  const bytes = fs.readFileSync(path.join(bundle, "icon", size + ".png"));
  return [handle, { cid: "logo-" + handle, name: handle + ".png", mime: "image/png", size: bytes.length,
    source: { kind: "inline", bytes: new Uint8Array(bytes) } }];
}));
const articles = createArticleFixture(session);
const mountComposer = (win, url) => {
  mountPage(win, session, url);
  if (articles.mount(win, url)) return;
  const editor = win.document.querySelector('[data-testid="tweetTextarea_0"]');
  if (!editor) return;
  const dialog = win.document.createElement("div");
  dialog.setAttribute("role", "dialog");
  editor.replaceWith(dialog);
  dialog.appendChild(editor);
  dialog.insertAdjacentHTML("beforebegin", '<main><div data-testid="tweetTextarea_0" contenteditable="true"></div><input type="file"></main>');
  dialog.insertAdjacentHTML("beforeend", '<input type="file" data-testid="fileInput"><div role="progressbar" aria-valuenow="16"></div>');
  const input = dialog.querySelector("input");
  input.addEventListener("change", () => {
    dialog.insertAdjacentHTML("beforeend", '<div role="progressbar" aria-label="正在准备媒体..."></div>');
    setTimeout(() => {
      dialog.insertAdjacentHTML("beforeend", '<div data-testid="attachments"><button aria-label="移除媒体"></button></div>');
      dialog.querySelector("[aria-label^=正在]")?.remove();
    }, 300);
  });
};
const tabs = new Map(),
  loading = new Set(),
  created = [];
let active = 0;
const loadTab = (id) => {
  const win = tabs.get(id);
  assert.ok(win, "Unknown tab " + id);
  return win;
};
const view = (id) => ({
  id,
  active: id === active,
  windowId: 1,
  status: loading.has(id) ? "loading" : "complete",
  url: loadTab(id).location.href,
});
const waitFor = async (predicate, ms = 18000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await predicate()) return;
    await wait(25);
  }
  throw Error("Timed out: " + JSON.stringify((await runs()).map((r) => r.states)));
};
globalThis.chrome = {
  runtime: {
    id: "test",
    getManifest: () => manifest,
    onInstalled: event(),
    onMessage: event(),
    onMessageExternal: event(),
    sendMessage: async () => {},
  },
  storage: { local: memory(), session: memory() },
  permissions: { contains: async () => true },
  windows: { update: async () => ({ id: 1, focused: true }), getLastFocused: async () => ({ id: 1 }) },
  sidePanel: { open: async () => {} },
  tabGroups: { update: async () => {} },
  scripting: {
    executeScript: async ({ target, func, args }) => {
      const win = loadTab(target.tabId);
      try {
        return [{ result: await evaluateInPage(win, func.toString(), structuredClone(args ?? [])) }];
      } catch (err) {
        console.error("Script failure", func.name, err.message);
        throw err;
      }
    },
  },
  tabs: {
    onUpdated: event(),
    onActivated: event(),
    onRemoved: event(),
    get: async (id) => view(id),
    group: async () => 1,
    query: async (q) => [...tabs.keys()].filter((id) => !q.active || id === active).map(view),
    create: async ({ url }) => {
      assert.equal(new URL(url).hostname, "x.com");
      const id = 100 + created.length;
      const win = new Window({
        url,
        settings: {
          disableJavaScriptFileLoading: true,
          disableCSSFileLoading: true,
          disableIframePageLoading: true,
        },
      });
      win.fetch = globalThis.fetch;
      mountComposer(win, url);
      tabs.set(id, win);
      created.push(id);
      return view(id);
    },
    reload: async (id) => chrome.tabs.update(id, { url: loadTab(id).location.href }),
    update: async (id, props) => {
      const win = loadTab(id);
      if (props.url) {
        assert.equal(new URL(props.url).hostname, "x.com");
        mountComposer(win, props.url);
      }
      if (props.active && active !== id) {
        active = id;
        chrome.tabs.onActivated.fire({ tabId: id, windowId: 1 });
      }
      if (props.url) chrome.tabs.onUpdated.fire(id, { status: "complete", url: props.url }, view(id));
      return view(id);
    },
    remove: async (id) => {
      const win = tabs.get(id);
      tabs.delete(id);
      chrome.tabs.onRemoved.fire(id);
      await win?.happyDOM.close();
    },
  },
};
console.log("background", manifest.version, "sha256", createHash("sha256").update(js).digest("hex"));
runInThisContext(js, { filename: "background.js" });
assert.equal(chrome.runtime.onMessage.listeners.size, 1);
const send = async (message) => {
  const res = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("No reply " + message.type)), 30000);
    const ack = chrome.runtime.onMessage.fire(structuredClone(message), { id: "test" }, (data) => {
      clearTimeout(timer);
      resolve(structuredClone(data));
    });
    assert.deepEqual(ack, [true]);
  });
  assert.ok(res?.ok, res?.error ?? message.type);
  return res;
};
const runs = async () => (await send({ type: "GET_DELIVERIES" })).runs;
const handles = ["alice", "bob", "cityhall"];
const message = (h) => "Unique content for " + h + ".";
const job = {
  jobId: "queue",
  origin: "extension",
  surface: "studio",
  cityHost: "zuchiangmai.com",
  authorDid: "did:zu:local",
  entityId: "me",
  draftId: "demo",
  contentCid: "demo",
  targets: handles.map((h) => ({ id: "acc-" + h, channel: "x", expectedHandle: "@" + h })),
  overrides: Object.fromEntries(
    handles.map((h) => ["acc-" + h, { mode: "customized", segments: [{ text: message(h), media: [pictures.get(h)] }] }]),
  ),
  work: { kind: "short", segments: [{ text: "Baseline only.", media: [] }], tags: [] },
};
const assess = async (handle) => {
  const [run] = await runs();
  assert.equal(session.active, handle);
  for (const h of handles) {
    const state = run.states["acc-" + h];
    assert.equal(state.state, "draft-ready", JSON.stringify(state));
    const doc = loadTab(state.tabId).document;
    assert.equal(doc.querySelector("main input")?.files?.length, 0);
    assert.equal(doc.querySelector("main div")?.textContent, "");
    assert.ok(doc.querySelector('[data-testid="attachments"]'));
    const file = doc.querySelector('[role="dialog"] input')?.files?.[0];
    assert.equal(file?.name, h + ".png");
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), pictures.get(h).source.bytes);
    const text = doc.querySelector('[role="dialog"] [data-testid="tweetTextarea_0"]')?.textContent;
    assert.equal(text, h + ": filled " + message(h));
  }
  console.log("verified active", handle, "and all three texts and PNG files");
};
const focus = async (h) => send({ type: "FOCUS_TARGET_TAB", ref: { runId: "queue", targetId: "acc-" + h } });
async function verifyPosts() {
  await send({ type: "START_DELIVERY", job });
  await waitFor(async () => {
    const [r] = await runs();
    if (Object.values(r.states).some((s) => s.state === "stopped")) throw Error(JSON.stringify(r.states));
    return (
      created.length === 3 &&
      active === 100 &&
      session.active === "alice" &&
      Object.values(r.states).every((s) => s.state === "draft-ready")
    );
  });
  await assess("alice");
  for (const h of ["bob", "cityhall", "alice", "cityhall", "bob", "alice"]) {
    await focus(h);
    await assess(h);
  }
  await send({ type: "PAUSE_DELIVERY", runId: "queue" });
  assert.equal((await runs())[0].paused, true);
  await assess("alice");
  console.log("pause preserved 3 ready tabs");
  await send({ type: "END_DELIVERY", runId: "queue" });
  assert.equal(tabs.size, 0);
  loading.add(103);
  await send({ type: "START_DELIVERY", job });
  await waitFor(() => chrome.tabs.onUpdated.listeners.size === 2);
  const pause = await send({ type: "PAUSE_DELIVERY", runId: "queue" });
  assert.equal(pause.runs[0].paused, true);
  assert.ok(Object.values(pause.runs[0].states).every((s) => s.state === "queued"));
  assert.equal(tabs.size, 0);
  assert.equal(chrome.tabs.onUpdated.listeners.size, 1);
  console.log("pause interrupted pending tab and removed load listener");
  const single = { ...job, targets: [job.targets[0]] };
  await send({ type: "START_DELIVERY", job: single });
  await waitFor(async () => (await runs())[0].states["acc-alice"].state === "draft-ready", 4000);
  console.log("restart succeeded");
  await send({ type: "END_DELIVERY", runId: "queue" });
  assert.equal(tabs.size, 0);
  assert.deepEqual(await runs(), []);
}
try {
  if (!process.argv.includes("--articles-only")) await verifyPosts();
  await articles.verify({ send, runs, waitFor, job, pictures, loadTab });
  assert.equal(tabs.size, 0);
  assert.deepEqual(await runs(), []);
  assert.equal(attemptedFetch, 0);
  console.log("PASS", session);
} catch (error) {
  console.error(error.message, error.stack?.split("\n").slice(1, 4));
  console.error("state", JSON.stringify((await runs()).map((r) => r.states)));
  process.exitCode = 1;
}
