globalThis.browser ??= globalThis.chrome;

(() => {
  "use strict";

  const DARK_STYLE_ID = "auto-dark-mode-filter";

  const DARK_CSS = `
    :where(html) {
      background-color: #fff;
    }
    html {
      filter: invert(1) hue-rotate(180deg) !important;
    }
    img, video, canvas, svg, picture,
    [class*="logo"], [id*="logo"],
    [role="img"] {
      filter: invert(1) hue-rotate(180deg) !important;
    }
  `;

  const domain = location.hostname;

  // The banner lives in a closed shadow root: the page can neither read its
  // buttons nor dispatch events at them, and only trusted clicks count. A
  // page that could drive the banner could record a preference the user never
  // chose (the shape of uBlock Origin's 2026 element-picker UXSS, where a site
  // drove privileged extension UI). Its stylesheet is inlined rather than
  // loaded from the extension, because a web-accessible resource would hand
  // every page the extension's internal UUID.
  const BANNER_CSS = `
:host {
  position: fixed;
  bottom: calc(24px + env(safe-area-inset-bottom, 0px));
  right: calc(24px + env(safe-area-inset-right, 0px));
  z-index: 2147483647;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.4;
  animation: adm-slide-in 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}

@keyframes adm-slide-in {
  from {
    opacity: 0;
    transform: translateY(16px) scale(0.96);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.adm-banner-inner {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  background: #1a1a2e;
  color: #e2e8f0;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 14px;
  padding: 14px 18px;
  box-shadow:
    0 8px 32px rgba(0, 0, 0, 0.45),
    0 0 0 1px rgba(255, 255, 255, 0.04);
  max-width: 480px;
}

.adm-banner-icon {
  font-size: 20px;
  flex-shrink: 0;
}

.adm-banner-text {
  flex: 1 1 200px;
  color: #cbd5e1;
}

.adm-banner-buttons {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.adm-btn {
  all: unset;
  cursor: pointer;
  padding: 7px 14px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  white-space: nowrap;
  transition: background 0.15s, transform 0.1s;
  -webkit-tap-highlight-color: transparent;
}

.adm-btn:active {
  transform: scale(0.96);
}

.adm-btn-yes {
  background: #6366f1;
  color: #fff;
}

.adm-btn-once {
  background: rgba(255, 255, 255, 0.08);
  color: #c7d2fe;
}

.adm-btn-no {
  background: transparent;
  color: #94a3b8;
}

.adm-banner-close {
  all: unset;
  cursor: pointer;
  font-size: 16px;
  color: #64748b;
  padding: 4px;
  border-radius: 6px;
  line-height: 1;
  flex-shrink: 0;
  transition: color 0.15s;
  -webkit-tap-highlight-color: transparent;
}

@media (hover: hover) {
  .adm-btn-yes:hover { background: #818cf8; }
  .adm-btn-once:hover { background: rgba(255, 255, 255, 0.14); }
  .adm-btn-no:hover { color: #e2e8f0; }
  .adm-banner-close:hover { color: #e2e8f0; }
}

@media (max-width: 600px), (pointer: coarse) {
  :host {
    left: calc(12px + env(safe-area-inset-left, 0px));
    right: calc(12px + env(safe-area-inset-right, 0px));
    bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  }
  .adm-banner-inner {
    max-width: none;
    padding: 14px 16px;
    gap: 10px;
  }
  .adm-banner-text {
    flex: 1 1 100%;
    font-size: 15px;
  }
  .adm-banner-buttons {
    flex: 1 1 100%;
    gap: 8px;
  }
  .adm-btn {
    flex: 1;
    text-align: center;
    padding: 12px 14px;
    font-size: 14px;
    min-height: 44px;
    box-sizing: border-box;
  }
  .adm-banner-close {
    padding: 10px 12px;
    font-size: 20px;
    min-width: 44px;
    min-height: 44px;
    text-align: center;
  }
}
  `;

  // Properties a page could use to hide the banner under a lure: set on the
  // host with !important so page stylesheets cannot override them.
  const HOST_STYLE = {
    position: "fixed",
    "z-index": "2147483647",
    display: "block",
    visibility: "visible",
    opacity: "1",
    "pointer-events": "auto",
    filter: "none",
    transform: "none",
    "clip-path": "none"
  };

  let bannerHost = null;

  // Hosts where we will NOT show the auto-prompt banner. Users who want dark
  // mode on these can still enable it manually from the popup -- we just don't
  // inject UI or run brightness detection unprompted on sensitive pages.
  // Keep this list conservative: false positives are cheap, but prompting on
  // a banking login page is bad UX.
  const SENSITIVE_HOSTS = new Set([
    "paypal.com",
    "chase.com",
    "wellsfargo.com",
    "bankofamerica.com",
    "citi.com",
    "capitalone.com",
    "americanexpress.com",
    "accounts.google.com",
    "login.microsoftonline.com",
    "login.live.com",
    "appleid.apple.com",
    "okta.com",
    "onelogin.com",
    "duosecurity.com",
    "1password.com",
    "lastpass.com",
    "bitwarden.com",
    "stripe.com"
  ]);

  function isSensitiveHost(host) {
    const h = (host || "").toLowerCase();
    if (SENSITIVE_HOSTS.has(h)) return true;
    for (const base of SENSITIVE_HOSTS) {
      if (h.endsWith("." + base)) return true;
    }
    return false;
  }

  function applyDarkMode() {
    if (document.getElementById(DARK_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = DARK_STYLE_ID;
    style.textContent = DARK_CSS;
    document.documentElement.appendChild(style);
  }

  function removeDarkMode() {
    const el = document.getElementById(DARK_STYLE_ID);
    if (el) el.remove();
  }

  function dismissBanner() {
    if (bannerHost) bannerHost.remove();
    bannerHost = null;
  }

  // DOM-based fallback brightness estimator.
  // Used when the capture path isn't available (e.g. privileged pages,
  // extension pages, or if the browser refuses the capture). It samples
  // getComputedStyle background colors, which misses images/gradients but
  // works everywhere a content script runs.
  function measureBrightnessDOM() {
    const samples = [];

    // Sample body / html background. A page that sets neither paints on the
    // browser's default white canvas, so a fully transparent root counts as
    // white rather than as the rgba(0, 0, 0, 0) the computed style reports.
    let rootPainted = false;
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const bg = getComputedStyle(el).backgroundColor;
      const rgb = parseRGB(bg);
      if (rgb && rgb.a > 0.1) {
        samples.push(rgb);
        rootPainted = true;
      }
    }
    if (!rootPainted) samples.push({ r: 255, g: 255, b: 255, a: 1 });

    // Sample a grid of elements across the viewport
    const step = 120;
    for (let x = step; x < window.innerWidth; x += step) {
      for (let y = step; y < window.innerHeight; y += step) {
        const el = document.elementFromPoint(x, y);
        if (!el) continue;
        const bg = getComputedStyle(el).backgroundColor;
        const rgb = parseRGB(bg);
        if (rgb && rgb.a > 0.1) samples.push(rgb);
      }
    }

    if (samples.length === 0) return 255; // assume bright if we can't tell

    // Weighted average luminance (perceived brightness)
    let totalLum = 0;
    for (const { r, g, b } of samples) {
      totalLum += 0.299 * r + 0.587 * g + 0.114 * b;
    }
    return totalLum / samples.length;
  }

  function parseRGB(str) {
    if (!str || str === "transparent") return null;
    const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    return {
      r: parseInt(m[1]),
      g: parseInt(m[2]),
      b: parseInt(m[3]),
      a: m[4] !== undefined ? parseFloat(m[4]) : 1
    };
  }

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function choose(action) {
    if (action === "yes") {
      // Remember for this domain
      browser.runtime.sendMessage({ type: "setDomainPref", pref: "dark" });
      applyDarkMode();
    } else if (action === "once") {
      // Apply now but don't remember
      applyDarkMode();
    } else if (action === "no") {
      // Remember "don't ask" for this domain
      browser.runtime.sendMessage({ type: "setDomainPref", pref: "light" });
    }
    // "dismiss": will ask again next visit
    dismissBanner();
  }

  function showBanner() {
    if (bannerHost) return;

    const host = document.createElement("div");
    for (const [prop, value] of Object.entries(HOST_STYLE)) {
      host.style.setProperty(prop, value, "important");
    }
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = BANNER_CSS;

    const inner = element("div", "adm-banner-inner");
    const buttons = element("div", "adm-banner-buttons");
    const button = (className, label, action, title) => {
      const b = element("button", className, label);
      b.type = "button";
      if (title) b.title = title;
      b.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        choose(action);
      });
      return b;
    };
    buttons.append(
      button("adm-btn adm-btn-yes", "Yes, darken it", "yes"),
      button("adm-btn adm-btn-once", "Just this once", "once"),
      button("adm-btn adm-btn-no", "No thanks", "no")
    );
    inner.append(
      element("span", "adm-banner-icon", "🌙"),
      element("span", "adm-banner-text", "This page looks pretty bright -- want dark mode?"),
      buttons,
      button("adm-banner-close", "✕", "dismiss", "Dismiss")
    );
    shadow.append(style, inner);

    bannerHost = host;
    document.documentElement.appendChild(host);

    // Auto-dismiss after 12 seconds if no interaction
    setTimeout(() => dismissBanner(), 12000);
  }

  // Ask the background to capture the tab and compute its luminance.
  // Returns a number in 0..255, or null if the capture path isn't available.
  async function measureBrightnessViaCapture() {
    try {
      const resp = await browser.runtime.sendMessage({ type: "measureBrightness" });
      if (resp && typeof resp.brightness === "number") return resp.brightness;
    } catch (_) { /* fall through to DOM path */ }
    return null;
  }

  // Prefer the capture path (a real screenshot, measured in the background);
  // fall back to DOM sampling on privileged pages where capture is refused.
  async function measureBrightness() {
    const viaCapture = await measureBrightnessViaCapture();
    if (viaCapture !== null) return viaCapture;
    return measureBrightnessDOM();
  }

  // Main logic
  async function init() {
    // Check global enabled setting
    const { settings } = await browser.runtime.sendMessage({ type: "getSettings" });
    if (!settings.enabled) return;

    // Never auto-prompt on sensitive hosts (banking, auth, password managers).
    // Users can still enable dark mode manually from the popup.
    if (isSensitiveHost(domain)) return;

    // Check domain preference
    const { pref } = await browser.runtime.sendMessage({ type: "getDomainPref" });

    if (pref === "dark") {
      applyDarkMode();
      return;
    }

    if (pref === "light") {
      // User said no for this domain, respect that
      return;
    }

    // No preference -- measure brightness when the page is idle, so we don't
    // compete with layout or JS work the page is still doing at load time.
    const threshold = settings.brightnessThreshold || 200;
    const run = async () => {
      const brightness = await measureBrightness();
      if (brightness >= threshold) showBanner();
    };

    const schedule = () => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(run, { timeout: 2000 });
      } else {
        setTimeout(run, 1500);
      }
    };

    // On Android it's common for a tab to load in the background (tap a link
    // from another app, from a notification, etc). Measuring + showing the
    // banner while the tab is hidden would waste work and the 12s dismiss
    // timer could fire before the user ever sees it. Wait until the tab is
    // actually visible.
    if (document.visibilityState === "hidden") {
      const onVis = () => {
        if (document.visibilityState === "visible") {
          document.removeEventListener("visibilitychange", onVis);
          schedule();
        }
      };
      document.addEventListener("visibilitychange", onVis);
    } else {
      schedule();
    }
  }

  // Listen for toggle messages from the popup
  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "toggleDark") {
      if (msg.enabled) {
        applyDarkMode();
      } else {
        removeDarkMode();
      }
    }
  });

  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", () => setTimeout(init, 500));
  }
})();
