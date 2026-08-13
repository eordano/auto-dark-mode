(() => {
  "use strict";

  const DARK_STYLE_ID = "auto-dark-mode-filter";
  const BANNER_ID = "auto-dark-mode-banner";

  const DARK_CSS = `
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
    const el = document.getElementById(BANNER_ID);
    if (el) el.remove();
  }

  // DOM-based fallback brightness estimator.
  // Used when captureTab + worker path isn't available (e.g. privileged pages,
  // extension pages, or if the browser refuses the capture). It samples
  // getComputedStyle background colors, which misses images/gradients but
  // works everywhere a content script runs.
  function measureBrightnessDOM() {
    const samples = [];

    // Sample body / html background
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const bg = getComputedStyle(el).backgroundColor;
      const rgb = parseRGB(bg);
      if (rgb) samples.push(rgb);
    }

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

  function showBanner() {
    if (document.getElementById(BANNER_ID)) return;

    const banner = document.createElement("div");
    banner.id = BANNER_ID;
    banner.innerHTML = `
      <div class="adm-banner-inner">
        <span class="adm-banner-icon">🌙</span>
        <span class="adm-banner-text">This page looks pretty bright -- want dark mode?</span>
        <div class="adm-banner-buttons">
          <button class="adm-btn adm-btn-yes" data-action="yes">Yes, darken it</button>
          <button class="adm-btn adm-btn-once" data-action="once">Just this once</button>
          <button class="adm-btn adm-btn-no" data-action="no">No thanks</button>
        </div>
        <button class="adm-banner-close" data-action="dismiss" title="Dismiss">✕</button>
      </div>
    `;

    banner.addEventListener("click", (e) => {
      const action = e.target.dataset.action;
      if (!action) return;

      if (action === "yes") {
        // Remember for this domain
        browser.runtime.sendMessage({ type: "setDomainPref", domain, pref: "dark" });
        applyDarkMode();
        dismissBanner();
      } else if (action === "once") {
        // Apply now but don't remember
        applyDarkMode();
        dismissBanner();
      } else if (action === "no") {
        // Remember "don't ask" for this domain
        browser.runtime.sendMessage({ type: "setDomainPref", domain, pref: "light" });
        dismissBanner();
      } else if (action === "dismiss") {
        // Just dismiss, will ask again next visit
        dismissBanner();
      }
    });

    document.documentElement.appendChild(banner);

    // Auto-dismiss after 12 seconds if no interaction
    setTimeout(() => dismissBanner(), 12000);
  }

  // Ask the background to capture the tab and compute luminance in a Worker.
  // Returns a number in 0..255, or null if the capture path isn't available.
  async function measureBrightnessViaWorker() {
    try {
      const resp = await browser.runtime.sendMessage({ type: "measureBrightness" });
      if (resp && typeof resp.brightness === "number") return resp.brightness;
    } catch (_) { /* fall through to DOM path */ }
    return null;
  }

  // Prefer the off-main-thread path (captureTab + OffscreenCanvas in a Worker);
  // fall back to DOM sampling on privileged pages where capture is refused.
  async function measureBrightness() {
    const viaWorker = await measureBrightnessViaWorker();
    if (viaWorker !== null) return viaWorker;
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
    const { pref } = await browser.runtime.sendMessage({ type: "getDomainPref", domain });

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
