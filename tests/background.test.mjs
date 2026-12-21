// What each sender may ask of background.js. Content scripts run inside web
// pages, so they must not reach other domains' preferences, the list of every
// saved domain, or the settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../background.js", import.meta.url), "utf8");
const ID = "auto-dark-mode@example.com";
const BASE = "moz-extension://4d0c7d4c-1111-4222-8333-444455556666/";

function load(initial = {}) {
  const store = structuredClone(initial);
  let listener = null;
  const browser = {
    runtime: {
      id: ID,
      getURL: (path) => BASE + path,
      onMessage: { addListener: (f) => { listener = f; } },
    },
    storage: {
      local: {
        get: async (key) => (key in store ? { [key]: structuredClone(store[key]) } : {}),
        set: async (obj) => { Object.assign(store, structuredClone(obj)); },
      },
    },
    tabs: { captureTab: async () => null },
  };
  vm.runInContext(SRC, vm.createContext({ browser, URL, console }));
  const send = (msg, sender) =>
    new Promise((resolve) => {
      if (listener(msg, sender, resolve) !== true) resolve(undefined);
    });
  return { store, send };
}

const page = (url = "https://evil.example/login") => ({ id: ID, url, tab: { id: 7, active: true, windowId: 1 } });
const popup = { id: ID, url: BASE + "popup.html" };
const androidPopup = { id: ID, url: BASE + "popup.html", tab: { id: 9, active: true, windowId: 1 } };
const SAVED = { domains: { "bank.example": "dark", "evil.example": "light" } };

test("a content script cannot list every saved domain", async () => {
  const { send } = load(SAVED);
  const r = await send({ type: "getAllDomains" }, page());
  assert.equal(r.domains, undefined);
  assert.match(r.error, /not available to content scripts/);
});

test("a content script cannot save settings or remove preferences", async () => {
  const { store, send } = load(SAVED);
  for (const msg of [
    { type: "saveSettings", settings: { enabled: false, brightnessThreshold: 0 } },
    { type: "removeDomainPref", domain: "bank.example" },
  ]) {
    const r = await send(msg, page());
    assert.match(r.error, /not available to content scripts/);
  }
  assert.equal(store.settings, undefined);
  assert.equal(store.domains["bank.example"], "dark");
});

test("a content script records only its own page's preference", async () => {
  const { store, send } = load(SAVED);
  await send({ type: "setDomainPref", domain: "bank.example", pref: "light" }, page());
  assert.equal(store.domains["bank.example"], "dark");
  assert.equal(store.domains["evil.example"], "light");
  await send({ type: "setDomainPref", domain: "bank.example", pref: "dark" }, page());
  assert.equal(store.domains["evil.example"], "dark");
  assert.equal(store.domains["bank.example"], "dark");
});

test("a content script reads only its own page's preference", async () => {
  const { send } = load(SAVED);
  const r = await send({ type: "getDomainPref", domain: "bank.example" }, page("https://news.example/"));
  assert.equal(r.pref, null);
  const own = await send({ type: "getDomainPref" }, page("https://bank.example/account"));
  assert.equal(own.pref, "dark");
});

test("a preference must be dark or light", async () => {
  const { store, send } = load(SAVED);
  const r = await send({ type: "setDomainPref", pref: "dark\nall" }, page());
  assert.match(r.error, /dark or light/);
  assert.equal(store.domains["evil.example"], "light");
});

test("the popup manages every domain and the settings, on desktop and Android", async () => {
  for (const sender of [popup, androidPopup]) {
    const { store, send } = load(SAVED);
    const all = await send({ type: "getAllDomains" }, sender);
    assert.deepEqual(Object.keys(all.domains).sort(), ["bank.example", "evil.example"]);
    await send({ type: "setDomainPref", domain: "docs.example", pref: "dark" }, sender);
    await send({ type: "removeDomainPref", domain: "bank.example" }, sender);
    await send({ type: "saveSettings", settings: { enabled: false, brightnessThreshold: 180 } }, sender);
    assert.deepEqual(store.domains, { "evil.example": "light", "docs.example": "dark" });
    assert.deepEqual(store.settings, { enabled: false, brightnessThreshold: 180 });
  }
});

test("settings are validated", async () => {
  const { store, send } = load();
  for (const settings of [
    { enabled: "yes", brightnessThreshold: 200 },
    { enabled: true, brightnessThreshold: "200" },
    { enabled: true, brightnessThreshold: 999 },
    null,
  ]) {
    const r = await send({ type: "saveSettings", settings }, popup);
    assert.match(r.error, /invalid settings/);
  }
  assert.equal(store.settings, undefined);
  const stored = load({ settings: { enabled: "x" } });
  const r = await stored.send({ type: "getSettings" }, page());
  assert.deepEqual({ ...r.settings }, { brightnessThreshold: 200, enabled: true });
});

test("messages from another extension are ignored", async () => {
  const { send } = load(SAVED);
  const r = await send({ type: "getAllDomains" }, { id: "other@example.com", url: "moz-extension://other/x.html" });
  assert.equal(r, undefined);
});
