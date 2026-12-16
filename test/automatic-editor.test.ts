import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  injectMediumArticleMainWorld,
  injectXArticleMainWorld,
  injectXArticleMediaMainWorld,
  probePageActiveHandleMainWorld,
} from "../src/adapters/overseas-injectors.ts";
import { evaluateInPage } from "./x-page-fixture.ts";

const article = {
  automatic: true,
  expectedHandle: "@Alice",
  title: "Verified story",
  plainText: "Private draft",
  htmlContent: "<p>Private draft</p>",
  reverseFigures: [],
};
const mediumMenu = '<div data-testid="userMenu"><a href="/@alice">Profile</a></div>';
const mention = '<article><a href="/@alice">Contributor</a></article>';
const xMenu =
  '<button data-testid="SideNav_AccountSwitcher_Button"><div data-testid="UserAvatar-Container-alice"></div></button>';

test("Medium ignores arbitrary author links, edited content, conflicting and hidden profiles", async () => {
  const win = new Window({ url: "https://medium.com/new-story" });
  try {
    const detect = (body: string) => {
      win.document.body.innerHTML = body;
      return evaluateInPage(win, probePageActiveHandleMainWorld.toString(), []);
    };
    assert.equal(detect(mention), "");
    assert.equal(detect('<div contenteditable="true">' + mediumMenu + "</div>"), "");
    assert.equal(detect("<div hidden>" + mediumMenu + "</div>"), "");
    assert.equal(detect(mention + mediumMenu.replace("alice", "bob")), "bob");
    assert.equal(detect(mediumMenu + mediumMenu.replace("alice", "bob")), "");
  } finally {
    await win.happyDOM.close();
  }
});

for (const platform of ["medium", "x"]) {
  for (const state of ["unknown", "other", "switched", "verified"]) {
    test(platform + " only autofills with the expected account in the editor menu: " + state, async () => {
      const medium = platform === "medium";
      const win = new Window({
        url: medium ? "https://medium.com/new-story" : "https://x.com/compose/articles/edit/1",
      });
      const menu = medium ? mediumMenu : xMenu;
      const content = medium
        ? '<h3 data-testid="editorTitleParagraph"></h3><div id="body" contenteditable="true"></div>'
        : '<textarea placeholder="Add a title"></textarea><div class="x-article-editor" id="body" contenteditable="true"></div>';
      try {
        const initial = state === "unknown" ? "" : state === "other" ? menu.replace("alice", "bob") : menu;
        win.document.body.innerHTML =
          "<header>" + initial + "</header>" + mention + '<nav><a href="/alice">Other</a></nav>' + content;
        let pastes = 0;
        const body = win.document.getElementById("body");
        const title = win.document.querySelector("h3, textarea");
        const header = win.document.querySelector("header");
        assert.ok(body && title && header);
        body.addEventListener("paste", (event) => {
          event.preventDefault();
          pastes++;
          body.textContent = article.plainText;
        });
        if (state === "switched") {
          title.addEventListener("focus", () => {
            header.innerHTML = menu.replace("alice", "bob");
          });
        }
        const fn = medium ? injectMediumArticleMainWorld : injectXArticleMainWorld;
        const result = await evaluateInPage(win, fn.toString(), [article]);
        const verified = state === "verified";
        assert.equal(pastes, verified ? 1 : 0);
        assert.equal(
          title instanceof win.HTMLTextAreaElement ? title.value : title.textContent,
          verified ? article.title : "",
        );
        assert.ok(result && typeof result === "object" && "ok" in result);
        assert.equal(result.ok, verified);
        if (!verified) assert.ok("code" in result && result.code === "account-mismatch");
      } finally {
        await win.happyDOM.close();
      }
    });
  }
}

test("X rejects attaching an image after switching accounts", async () => {
  const win = new Window({ url: "https://x.com/compose/articles/edit/1" });
  try {
    win.document.body.innerHTML = xMenu.replace("alice", "bob") + '<input type="file" accept="image/png">';
    let writes = 0;
    win.document.querySelector("input")?.addEventListener("change", () => writes++);
    const result = await evaluateInPage(win, injectXArticleMediaMainWorld.toString(), [
      {
        ...article,
        role: "cover",
        file: { name: "photo.png", mime: "image/png", base64: "eA==" },
      },
    ]);
    assert.equal(writes, 0);
    assert.ok(result && typeof result === "object" && "code" in result && result.code === "account-mismatch");
  } finally {
    await win.happyDOM.close();
  }
});

test("manual Medium fill tolerates an unavailable menu but rejects a verified different account", async () => {
  const win = new Window({ url: "https://medium.com/new-story" });
  try {
    for (const menu of ["", mediumMenu.replace("alice", "bob")]) {
      win.document.body.innerHTML = menu + '<div contenteditable="true"></div>';
      let writes = 0;
      const editor = win.document.querySelector('[contenteditable]');
      assert.ok(editor);
      editor.addEventListener("paste", (event) => {
        writes++;
        if (event instanceof win.ClipboardEvent) editor.textContent = event.clipboardData?.getData("text/plain") ?? "";
      });
      const result = await evaluateInPage(win, injectMediumArticleMainWorld.toString(), [
        { ...article, automatic: false },
      ]);
      assert.equal(writes, menu ? 0 : 1);
      assert.equal(editor.textContent, menu ? "" : article.plainText);
      assert.ok(result && typeof result === "object" && "ok" in result);
      assert.equal(result.ok, !menu);
      assert.equal("activeHandle" in result, false);
    }
  } finally {
    await win.happyDOM.close();
  }
});
