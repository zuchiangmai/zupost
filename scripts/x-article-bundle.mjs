import assert from "node:assert/strict";

const editBase = "https://x.com/compose/articles/edit/";
const remote = "https://pbs.twimg.com/media/";
const blob = "blob:https://x.com/";
const handles = ["alice", "cityhall", "bob"];
const heading = "Nine observations";
const paragraphs = Array.from({ length: 9 }, (_, i) => "Observation " + (i + 1) + ". Notes on the discussion and supporting evidence.");
const ending = "This last paragraph must survive a reload.";
const titleFor = (handle) => "Complete article for " + handle;
const leadFor = (handle) => "Edition prepared for " + handle + ".";

function makeJob(base, pictures, scenario) {
  const targets = (scenario === "complete" ? handles : ["alice"]).map((handle) => ({
    id: "article-" + handle,
    channel: "x-article",
    expectedHandle: "@" + handle,
  }));
  const asset = (index) => ({
    ...pictures.get(handles[index % handles.length]),
    cid: "photo-" + index,
    name: "photo-" + index + ".png",
  });
  const work = {
    kind: "article",
    title: "Unedited title",
    lead: "Unedited lead",
    cleanHtml: "<h2>" + heading + "</h2>" + [...paragraphs, ending].map((p) => "<p>" + p + "</p>").join(""),
    plainText: [heading, ...paragraphs, ending].join("\n\n"),
    links: [],
    figures: [],
  };
  if (scenario === "complete") {
    work.cover = asset(0);
    work.figures = paragraphs.map((_, i) => ({
      blockIndex: i + 1,
      caption: "Figure " + (i + 1),
      asset: asset(i + 1),
    }));
  }
  return {
    ...base,
    jobId: "article-" + scenario,
    draftId: "article-" + scenario,
    work,
    targets,
    overrides: Object.fromEntries(handles.map((h) => [
      "article-" + h, { mode: "customized", title: titleFor(h), lead: leadFor(h) },
    ])),
  };
}

function markLoaded(img) {
  Object.defineProperties(img, {
    naturalWidth: { value: 640 },
    naturalHeight: { value: 360 },
    complete: { value: true },
  });
}

export function createArticleFixture(session) {
  const articles = new Map();
  const violations = [];
  let scenario;
  let nextId = 9000;

  function checkPending() {
    for (const article of articles.values()) {
      if (article.saving) violations.push("Left before saving " + article.url);
    }
  }

  function editor(win, article, reopen) {
    const doc = win.document;
    if (article.owner !== session.active) violations.push("Wrong owner at " + article.url);
    const main = doc.querySelector("main");
    main.innerHTML = [
      '<header data-article-part="header-start"><span>草稿</span><span>562 个字</span><span>已保存</span></header>',
      '<button type="button" aria-label="发布">发布</button>',
      '<figure data-article-part="cover"></figure><input type="file" accept="image/jpeg,image/png,image/webp">',
      '<textarea data-article-part="title" placeholder="添加标题"></textarea>',
      '<div data-article-part="byline"><a href="/' + article.owner + '">@' + article.owner + '</a></div>',
      '<div contenteditable="true" role="textbox" data-lexical-editor="true" data-article-part="body"><p><br></p></div>',
      '<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4" multiple>',
    ].join("");
    const status = main.querySelector("header span:last-child");
    const title = main.querySelector("textarea");
    const cover = main.querySelector("figure");
    const body = main.querySelector('[data-article-part="body"]');
    main.querySelector("button").addEventListener("click", () => violations.push("Clicked Publish"));
    if (reopen) {
      article.reopens++;
      if (!article.saved) {
        violations.push("Reopened without a save at " + article.url);
        return;
      }
      title.value = article.saved.title;
      cover.innerHTML = article.saved.cover;
      body.innerHTML = article.saved.html;
      main.querySelectorAll("img").forEach(markLoaded);
      if (scenario !== "recovery" || article.reopens > 1) {
        main.addEventListener("paste", () => violations.push("Rewrote a saved article"));
        main.addEventListener("input", () => violations.push("Edited a saved article"));
        return;
      }
      main.addEventListener("paste", (event) => {
        if (!event.clipboardData.files[0]) violations.push("Replaced the existing text");
      });
      title.addEventListener("input", () => violations.push("Replaced the existing title"));
    }

    function change() {
      if (session.active !== article.owner) violations.push("Wrote under another login");
      status.textContent = "正在保存...";
      clearTimeout(article.saving);
      article.saving = setTimeout(() => {
        article.saving = undefined;
        if (session.active !== article.owner) violations.push("Switched during save");
        if (scenario === "failed") {
          status.textContent = "无法保存";
          article.failed = true;
          return;
        }
        const copy = body.cloneNode(true);
        const captions = body.querySelectorAll("textarea");
        copy.querySelectorAll("textarea").forEach((el, index) => { el.textContent = captions[index].value; });
        if (scenario === "truncated") copy.lastElementChild?.remove();
        article.saved = {
          title: title.value,
          cover: cover.innerHTML.replaceAll(blob, remote),
          html: copy.innerHTML.replaceAll(blob, remote),
        };
        status.textContent = "已保存";
      }, 550);
    }
    title.addEventListener("input", change);
    body.addEventListener("input", change);
    const input = main.querySelector('input[type="file"]');
    input.addEventListener("change", () => {
      const file = input.files[0];
      article.uploads.push(file);
      cover.innerHTML = '<img alt="文章封面图片" src="' + blob + file.name + '">';
      markLoaded(cover.querySelector("img"));
      change();
    });
    body.addEventListener("paste", (event) => {
      event.preventDefault();
      const file = event.clipboardData.files[0];
      if (!file) {
        body.innerHTML = event.clipboardData.getData("text/html").replaceAll(/<(\/?)h1>/g, "<$1h2>");
      } else {
        article.uploads.push(file);
        const node = win.getSelection()?.anchorNode;
        const leaf = node?.nodeType === win.Node.TEXT_NODE ? node.parentElement : node;
        const selected = leaf?.closest('[data-article-part="body"] > *');
        if (!selected) {
          violations.push("Missing insertion point for " + file.name);
          return;
        }
        const block = doc.createElement("div");
        block.setAttribute("data-lexical-decorator", "true");
        block.setAttribute("contenteditable", "false");
        block.innerHTML = '<figure><img alt="" src="' + blob + file.name + '"><textarea placeholder="提供字幕（可选）"></textarea></figure>';
        markLoaded(block.querySelector("img"));
        selected.replaceWith(block);
      }
      change();
    });
  }

  function mount(win, url) {
    checkPending();
    if (!url.startsWith("https://x.com/compose/articles")) return false;
    const doc = win.document;
    const button = doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    button.removeAttribute("data-testid");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-label", "账号菜单");
    button.innerHTML = '<img alt="@' + session.active + '">';
    doc.querySelector('[data-testid="AppTabBar_Profile_Link"]').outerHTML =
      '<nav><a aria-label="个人资料" href="/' + session.active + '">个人资料</a><span>Saved</span></nav>';
    doc.body.insertAdjacentHTML("beforeend", '<span hidden>已保存</span><main><button type="button">撰写文章</button></main>');
    doc.querySelector("#layers").addEventListener("click", checkPending);
    if (url.startsWith(editBase)) {
      const article = articles.get(url);
      assert.ok(article, "Unexpected draft " + url);
      editor(win, article, true);
    } else {
      if (scenario === "recovery") {
        const [article] = articles.values();
        const link = doc.createElement("a");
        link.href = article.url;
        link.textContent = article.saved.title;
        doc.querySelector("main").append(link);
      }
      doc.querySelector("main button").addEventListener("click", () => {
        const article = { owner: session.active, url: editBase + ++nextId, reopens: 0, uploads: [] };
        articles.set(article.url, article);
        win.happyDOM.setURL(article.url);
        editor(win, article, false);
      });
    }
    return true;
  }

  async function verify({ send, runs, waitFor, job, pictures, loadTab }) {
    const start = async (target) => {
      const sender = { id: chrome.runtime.id, frameId: 0, url: chrome.runtime.getURL("sidepanel.html") };
      const result = await send({ type: "START_DELIVERY", job: { ...target, directXArticles: true } }, sender);
      assert.equal(result.ok, true, result.error);
    };
    scenario = "recovery";
    const existing = makeJob(job, pictures, "complete");
    const recovery = { ...existing, jobId: "recovery", draftId: "recovery", targets: [existing.targets[0]] };
    const url = editBase + ++nextId;
    const assets = existing.work.figures.map((figure) => figure.asset);
    const cover = '<img alt="Cover" src="' + remote + existing.work.cover.name + '">';
    const saved = {
      title: titleFor("alice"), cover,
      html: "<p>" + leadFor("alice") + "</p><h2>" + heading + "</h2>" +
        paragraphs.map((text, i) => "<p>" + text + "</p>" + (i < 5
          ? '<div data-lexical-decorator="true"><figure><img src="' + remote + assets[i].name +
            '"><textarea>Figure ' + (i + 1) + '</textarea></figure></div>'
          : i === 5 ? "<p><br></p>" : "<p>ZUPOSTIMG00" + i + "</p>")).join("") + "<p>" + ending + "</p>",
    };
    const partial = { owner: "alice", url, saved, reopens: 0, uploads: [] };
    articles.set(url, partial);
    await start(recovery);
    await waitFor(async () => {
      const [{ states }] = await runs();
      assert.deepEqual(violations, []);
      assert.equal(articles.size, 1);
      const state = states["article-alice"];
      assert.notEqual(state.state, "stopped", JSON.stringify(state));
      return state.state === "draft-ready";
    }, 75000);
    assert.equal((await runs())[0].states["article-alice"].draftUrl, url);
    assert.ok(partial.reopens >= 2);
    assert.deepEqual(partial.uploads.map((file) => file.name), assets.slice(5).map((file) => file.name));
    assert.equal(partial.saved.cover, cover);
    assert.doesNotMatch(partial.saved.html, /ZUPOSTIMG/);
    assert.equal((partial.saved.html.match(/<figure>/g) ?? []).length, 9);
    await send({ type: "END_DELIVERY", runId: recovery.jobId });
    assert.equal((await chrome.tabs.query({})).length, 0);
    console.log("recovered the original draft with a missing marker, exactly four uploads and no duplicate");
    for (scenario of ["truncated", "failed", "complete"]) {
      articles.clear();
      const delivery = makeJob(job, pictures, scenario);
      await start(delivery);
      await waitFor(async () => {
        const [{ states }] = await runs();
        assert.deepEqual(violations, []);
        if (scenario !== "complete") return ["draft-ready", "stopped"].includes(states["article-alice"].state);
        for (const [id, state] of Object.entries(states)) {
          assert.notEqual(state.state, "stopped", JSON.stringify(state));
          if (state.state !== "draft-ready") continue;
          const article = articles.get(state.draftUrl);
          assert.ok(article?.reopens > 0, id + " was ready before a fresh read");
          assert.equal(id, "article-" + article.owner);
        }
        return session.active === "alice" && Object.values(states).every((s) => s.state === "draft-ready");
      }, 210000);
      const [{ states }] = await runs();
      assert.equal(articles.size, delivery.targets.length, "Each target needs one unique article");
      if (scenario !== "complete") {
        const [article] = articles.values();
        assert.equal(states["article-alice"].state, "stopped", scenario + " draft must not be ready");
        assert.equal(session.active, "alice");
        if (scenario === "truncated") {
          assert.ok(article.reopens > 0);
          assert.ok(!article.saved.html.includes(ending));
        } else {
          assert.ok(article.failed);
          assert.equal(article.saved, undefined);
        }
        console.log("rejected", scenario, "draft despite unrelated Saved labels");
      } else {
        const assets = [delivery.work.cover, ...delivery.work.figures.map((figure) => figure.asset)];
        for (const handle of handles) {
          const article = articles.get(states["article-" + handle].draftUrl);
          assert.equal(article.owner, handle);
          assert.equal(article.uploads.length, assets.length);
          for (const file of article.uploads) {
            const expected = assets.find((asset) => asset.name === file.name);
            assert.deepEqual(new Uint8Array(await file.arrayBuffer()), expected.source.bytes);
          }
        }
        for (const handle of ["bob", "cityhall", "alice"]) {
          const id = "article-" + handle;
          await send({ type: "FOCUS_TARGET_TAB", ref: { runId: delivery.jobId, targetId: id } });
          const [run] = await runs();
          const state = run.states[id];
          assert.equal(state.state, "draft-ready", JSON.stringify(state));
          assert.equal(session.active, handle);
          assert.equal(state.draftUrl, states[id].draftUrl);
          const win = loadTab(state.tabId);
          const doc = win.document;
          assert.equal(win.location.href, state.draftUrl);
          assert.equal(doc.querySelector('[data-article-part="byline"] a').pathname, "/" + handle);
          assert.equal(doc.querySelector('[data-article-part="title"]').value, titleFor(handle));
          assert.equal(doc.querySelector('[data-article-part="cover"] img').src, remote + assets[0].name);
          const blocks = Array.from(doc.querySelector('[data-article-part="body"]').children, (block) => {
            const image = block.querySelector("img");
            if (image) return [image.src, block.querySelector("textarea").value];
            return [block.localName, block.textContent];
          });
          assert.deepEqual(blocks, [
            ["p", leadFor(handle)],
            ["h2", heading],
            ...paragraphs.flatMap((text, i) => [["p", text], [remote + assets[i + 1].name, "Figure " + (i + 1)]]),
            ["p", ending],
          ]);
          assert.equal(articles.size, handles.length, "Review must reopen the same drafts");
          console.log("reopened", handle, "with title, lead, heading, cover, nine captioned images and complete text");
        }
      }
      assert.deepEqual(violations, []);
      await send({ type: "END_DELIVERY", runId: delivery.jobId });
      if (scenario !== "complete") {
        const [article] = articles.values();
        const state = states["article-alice"];
        assert.equal(state.code, "save-pending");
        assert.equal(state.draftUrl, article.url);
        const editors = (await chrome.tabs.query({})).map(({ id, url }) => [id, url]);
        assert.deepEqual(editors, [[state.tabId, article.url]], "Keep only the unverified editor for the writer");
        assert.equal(loadTab(state.tabId).document.querySelector('[data-article-part="title"]').value, titleFor("alice"));
        await chrome.tabs.remove(state.tabId);
      }
      assert.equal((await chrome.tabs.query({})).length, 0);
    }
  }
  const savedArticles = () => Array.from(articles.values())
    .filter((article) => article.owner === session.active && article.saved)
    .map((article) => article.url);
  return { mount, verify, violations, savedArticles };
}
