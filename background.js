// Domain preferences:
//   "dark"     -> always apply dark mode filter (auto-apply on load)
//   "light"    -> user declined, don't ask again for this domain
//   undefined  -> no preference yet, will prompt if bright detected

// Lazy-initialized worker for off-main-thread pixel luminance analysis.
// The background event page may be torn down between uses; resetting to null
// each time is fine, and we recreate on demand.
let brightnessWorker = null;
function getWorker() {
  if (!brightnessWorker) {
    brightnessWorker = new Worker(browser.runtime.getURL("brightness-worker.js"));
  }
  return brightnessWorker;
}

// Capture the given tab's visible area, decode it at a reduced size,
// and compute perceived luminance in a Worker using OffscreenCanvas.
// Returns brightness in 0..255, or null if capture is not possible
// (privileged pages, discarded tabs, etc).
async function measureBrightnessForTab(tabId) {
  // JPEG at low quality is fine -- we're averaging luminance, not inspecting detail.
  const dataUrl = await browser.tabs.captureTab(tabId, { format: "jpeg", quality: 40 });
  const blob = await (await fetch(dataUrl)).blob();
  // Downscale to ~320px wide before the worker ever touches it.
  // This keeps pixel count small (~100k instead of millions) and the
  // average luminance is unchanged by resampling for our purposes.
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: 320,
    resizeQuality: "low"
  });

  const worker = getWorker();
  return new Promise((resolve, reject) => {
    const onMessage = (e) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      if (e.data && typeof e.data.brightness === "number") {
        resolve(e.data.brightness);
      } else {
        reject(new Error(e.data && e.data.error || "worker returned no brightness"));
      }
    };
    const onError = (err) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(err);
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    // Transfer the bitmap so we don't copy pixel data across the thread boundary.
    worker.postMessage({ bitmap, stride: 4 }, [bitmap]);
  });
}

browser.runtime.onMessage.addListener((msg, sender) => {
  // Defensive: only accept messages from our own extension. Content scripts
  // and the popup both have sender.id === runtime.id. externally_connectable
  // is not set in the manifest, so this should never fire in practice -- but
  // a one-line check is cheap insurance.
  if (sender.id && sender.id !== browser.runtime.id) return;

  if (msg.type === "getDomainPref") {
    return browser.storage.local.get("domains").then(data => {
      const domains = data.domains || {};
      return { pref: domains[msg.domain] || null };
    });
  }

  if (msg.type === "setDomainPref") {
    return browser.storage.local.get("domains").then(data => {
      const domains = data.domains || {};
      domains[msg.domain] = msg.pref;
      return browser.storage.local.set({ domains });
    });
  }

  if (msg.type === "removeDomainPref") {
    return browser.storage.local.get("domains").then(data => {
      const domains = data.domains || {};
      delete domains[msg.domain];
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
      return {
        settings: data.settings || {
          brightnessThreshold: 200,  // 0-255, higher = only trigger on very bright pages
          enabled: true
        }
      };
    });
  }

  if (msg.type === "saveSettings") {
    return browser.storage.local.set({ settings: msg.settings });
  }

  if (msg.type === "measureBrightness") {
    const tabId = sender.tab && sender.tab.id;
    if (typeof tabId !== "number") {
      return Promise.resolve({ brightness: null });
    }
    return measureBrightnessForTab(tabId)
      .then(brightness => ({ brightness }))
      .catch(err => ({ brightness: null, error: String(err && err.message || err) }));
  }
});
