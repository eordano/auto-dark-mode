// The page must not be able to read or drive the banner content.js injects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../content.js", import.meta.url), "utf8");

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = {};
    this.parent = null;
    this.textContent = "";
    this.className = "";
    this.id = "";
    this.shadowMode = null;
    this.shadow = null;
    const props = {};
    this.style = { props, setProperty: (k, v, p) => { props[k] = [v, p]; } };
  }
  append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
  appendChild(n) { this.append(n); return n; }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  addEventListener(type, f) { (this.listeners[type] ||= []).push(f); }
  attachShadow({ mode }) { this.shadowMode = mode; this.shadow = new El("#shadow-root"); return this.shadow; }
  fire(type, isTrusted) { for (const f of this.listeners[type] || []) f({ type, isTrusted, target: this }); }
  *walk() {
    yield this;
    for (const c of this.children) yield* c.walk();
    if (this.shadow) yield* this.shadow.walk();
  }
}

async function loadPage({ brightness = 250 } = {}) {
  const html = new El("html");
  const sent = [];
  const timers = [];
  const document = {
    documentElement: html,
    body: null,
    readyState: "complete",
    visibilityState: "visible",
    createElement: (tag) => new El(tag),
    getElementById: (id) => { for (const el of html.walk()) if (el.id === id) return el; return null; },
    addEventListener() {},
  };
  const browser = {
    runtime: {
      sendMessage: async (msg) => {
        sent.push(msg);
        if (msg.type === "getSettings") return { settings: { enabled: true, brightnessThreshold: 200 } };
        if (msg.type === "getDomainPref") return { pref: null };
        if (msg.type === "measureBrightness") return { brightness };
        return undefined;
      },
      onMessage: { addListener() {} },
    },
  };
  const window = { requestIdleCallback: (f) => f(), addEventListener() {}, innerWidth: 0, innerHeight: 0 };
  const ctx = vm.createContext({
    browser, document, window, location: { hostname: "bright.example" },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    getComputedStyle: () => ({ backgroundColor: "rgb(255, 255, 255)" }),
    console,
  });
  vm.runInContext(SRC, ctx);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const host = html.children.find((c) => c.shadowMode !== null) || null;
  const button = (cls) => [...(host ? host.shadow.walk() : [])].find((e) => e.className.split(" ").includes(cls));
  return { html, host, button, sent };
}

test("the banner sits in a closed shadow root the page cannot query", async () => {
  const { host } = await loadPage();
  assert.ok(host, "banner shown on a bright page");
  assert.equal(host.shadowMode, "closed");
  assert.equal(host.id, "");
  for (const prop of ["opacity", "visibility", "display", "pointer-events", "z-index", "position"]) {
    assert.equal(host.style.props[prop]?.[1], "important", `${prop} is set !important`);
  }
});

test("synthetic clicks from the page do nothing", async () => {
  const { host, button, sent } = await loadPage();
  for (const cls of ["adm-btn-yes", "adm-btn-no", "adm-btn-once", "adm-banner-close"]) {
    button(cls).fire("click", false);
  }
  host.fire("click", false);
  assert.equal(sent.filter((m) => m.type === "setDomainPref").length, 0);
  assert.ok(host.parent, "banner still shown");
});

test("a trusted click records the preference for the page's own host only", async () => {
  const { html, host, button, sent } = await loadPage();
  button("adm-btn-yes").fire("click", true);
  const set = JSON.parse(JSON.stringify(sent.filter((m) => m.type === "setDomainPref")));
  assert.deepEqual(set, [{ type: "setDomainPref", pref: "dark" }]);
  assert.equal(host.parent, null, "banner dismissed");
  assert.ok(html.children.some((c) => c.id === "auto-dark-mode-filter"), "dark filter applied");
});

test("dark filter sets a zero-specificity white fallback background on html", async () => {
  const { html, button } = await loadPage();
  button("adm-btn-once").fire("click", true);
  const style = html.children.find((c) => c.id === "auto-dark-mode-filter");
  assert.ok(style, "dark filter style injected");
  assert.match(style.textContent, /:where\(html\)\s*\{\s*background-color:\s*#fff;\s*\}/);
  assert.doesNotMatch(style.textContent, /background-color:[^;]*!important/);
});

test("content.js builds no markup from strings", () => {
  assert.doesNotMatch(SRC, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
});
