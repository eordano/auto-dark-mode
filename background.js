// Chromium exposes the WebExtension API as `chrome`; alias it so the rest of
// the code is written once against the standard `browser` namespace.
globalThis.browser ??= globalThis.chrome;

// Domain preferences:
//   "dark"     -> always apply dark mode filter (auto-apply on load)
//   "light"    -> user declined, don't ask again for this domain
//   undefined  -> no preference yet, will prompt if bright detected

// Rec. 601 perceived luminance over a strided sample of the bitmap's pixels.
// Returns 0..255. This runs in the background context, which is already off
// every page's main thread; Chromium's extension service worker cannot spawn
// a dedicated Worker, so the loop lives here rather than in one.
function brightnessOfBitmap(bitmap, stride = 4) {
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, width, height);
  let total = 0;
  let count = 0;
  for (let y = 0; y < height; y += stride) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += stride) {
      const i = row + x * 4;
      total += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      count++;
    }
  }
  return count > 0 ? total / count : 255;
}

// Firefox can capture any tab by id; Chromium only captures the active tab of
// a window. The content script waits until its document is visible before
// asking, so on Chromium the sender is normally the active tab -- when it is
// not, return null and let the content script fall back to DOM sampling.
async function captureTab(tab, options) {
  if (typeof browser.tabs.captureTab === "function") {
    return browser.tabs.captureTab(tab.id, options);
  }
  if (!tab.active) return null;
  return browser.tabs.captureVisibleTab(tab.windowId, options);
}

// Capture the given tab's visible area, decode it at a reduced size,
// and compute perceived luminance with an OffscreenCanvas.
// Returns brightness in 0..255, or null if capture is not possible
// (privileged pages, discarded tabs, etc).
async function measureBrightnessForTab(tab) {
  // JPEG at low quality is fine -- we're averaging luminance, not inspecting detail.
  const dataUrl = await captureTab(tab, { format: "jpeg", quality: 40 });
  if (!dataUrl) return null;
  const blob = await (await fetch(dataUrl)).blob();
  // Downscale to ~320px wide before reading any pixels.
  // This keeps pixel count small (~100k instead of millions) and the
  // average luminance is unchanged by resampling for our purposes.
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: 320,
    resizeQuality: "low"
  });

  return brightnessOfBitmap(bitmap, 4);
}

// Content scripts run inside every web page, so they are the least trusted
// sender this background has. They may only read the settings, measure their
// own tab, and read or record the preference of the page they run in -- the
// host comes from the sender, never from the message. Listing every saved
// domain (a browsing history), saving settings and removing preferences are
// for the extension's own pages (the popup) only.
const CONTENT_SCRIPT_TYPES = new Set([
  "getSettings",
  "getDomainPref",
  "setDomainPref",
  "measureBrightness"
]);
const PREFS = new Set(["dark", "light"]);
const DEFAULT_SETTINGS = {
  brightnessThreshold: 200,  // 0-255, higher = only trigger on very bright pages
  enabled: true
};

// An extension page is recognized by its URL, not by the absence of a tab:
// Firefox for Android opens the toolbar popup as a tab.
function isExtensionPage(sender) {
  const url = typeof sender.url === "string" ? sender.url : "";
  return url !== "" && url.startsWith(browser.runtime.getURL(""));
}

function senderHost(sender) {
  try {
    return new URL(sender.url).hostname;
  } catch (_) {
    return "";
  }
}

function validSettings(settings) {
  if (!settings || typeof settings !== "object") return null;
  const threshold = settings.brightnessThreshold;
  if (typeof settings.enabled !== "boolean") return null;
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) return null;
  return { enabled: settings.enabled, brightnessThreshold: threshold };
}

function handleMessage(msg, sender) {
  if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
  if (!sender || sender.id !== browser.runtime.id) return;

  const fromPage = !isExtensionPage(sender);
  if (fromPage && !CONTENT_SCRIPT_TYPES.has(msg.type)) {
    return Promise.resolve({ error: `${msg.type} is not available to content scripts` });
  }
  const domain = fromPage ? senderHost(sender) : msg.domain;
  const hasDomain = typeof domain === "string" && domain !== "";

  if (msg.type === "getDomainPref") {
    if (!hasDomain) return Promise.resolve({ pref: null });
    return browser.storage.local.get("domains").then(data => {
      const pref = (data.domains || {})[domain];
      return { pref: PREFS.has(pref) ? pref : null };
    });
  }

  if (msg.type === "setDomainPref") {
    if (!hasDomain) return Promise.resolve({ error: "no domain to record a preference for" });
    if (!PREFS.has(msg.pref)) return Promise.resolve({ error: "pref must be dark or light" });
    return browser.storage.local.get("domains").then(data => {
      const domains = data.domains || {};
      domains[domain] = msg.pref;
      return browser.storage.local.set({ domains });
    });
  }

  if (msg.type === "removeDomainPref") {
    if (!hasDomain) return Promise.resolve({ error: "domain required" });
    return browser.storage.local.get("domains").then(data => {
      const domains = data.domains || {};
      delete domains[domain];
      return browser.storage.local.set({ domains });
    });
  }

  if (msg.type === "getAllDomains") {
    return browser.storage.local.get("domains").then(data => {
      return { domains: data.domains || {} };
    });
  }

  if (msg.type === "getSettings") {
    return browser.storage.local.get("settings").then(data => {
      return { settings: validSettings(data.settings) || { ...DEFAULT_SETTINGS } };
    });
  }

  if (msg.type === "saveSettings") {
    const settings = validSettings(msg.settings);
    if (!settings) return Promise.resolve({ error: "invalid settings" });
    return browser.storage.local.set({ settings });
  }

  if (msg.type === "measureBrightness") {
    const tab = sender.tab;
    if (!tab || typeof tab.id !== "number") {
      return Promise.resolve({ brightness: null });
    }
    return measureBrightnessForTab(tab)
      .then(brightness => ({ brightness }))
      .catch(err => ({ brightness: null, error: String(err && err.message || err) }));
  }
}

// Firefox resolves a returned promise into the reply; Chromium does not, so
// reply through sendResponse and return true to keep the channel open.
browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const result = handleMessage(msg, sender);
  if (!result) return;
  result.then(sendResponse, err => sendResponse({ error: String(err && err.message || err) }));
  return true;
});
