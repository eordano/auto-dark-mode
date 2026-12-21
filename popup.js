globalThis.browser ??= globalThis.chrome;

document.addEventListener("DOMContentLoaded", async () => {
  const globalToggle = document.getElementById("globalToggle");
  const currentDomainEl = document.getElementById("currentDomain");
  const currentStatusEl = document.getElementById("currentStatus");
  const btnDarken = document.getElementById("btnDarken");
  const btnReset = document.getElementById("btnReset");
  const thresholdSlider = document.getElementById("threshold");
  const thresholdVal = document.getElementById("thresholdVal");
  const domainList = document.getElementById("domainList");

  let currentDomain = null;
  let currentPref = null;

  // Load settings
  const { settings } = await browser.runtime.sendMessage({ type: "getSettings" });
  globalToggle.checked = settings.enabled;
  thresholdSlider.value = settings.brightnessThreshold || 200;
  thresholdVal.textContent = thresholdSlider.value;

  // Get current tab domain
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    if (tabs[0] && tabs[0].url) {
      const url = new URL(tabs[0].url);
      currentDomain = url.hostname;
      currentDomainEl.textContent = currentDomain;

      const { pref } = await browser.runtime.sendMessage({
        type: "getDomainPref",
        domain: currentDomain
      });
      currentPref = pref;
      updateStatusBadge(pref);
    }
  } catch (e) {
    currentDomainEl.textContent = "N/A";
  }

  function updateStatusBadge(pref) {
    currentStatusEl.className = "site-status";
    if (pref === "dark") {
      currentStatusEl.textContent = "dark mode";
      btnDarken.textContent = "Remove dark";
    } else if (pref === "light") {
      currentStatusEl.classList.add("light");
      currentStatusEl.textContent = "keeping light";
      btnDarken.textContent = "Apply dark";
    } else {
      currentStatusEl.classList.add("none");
      currentStatusEl.textContent = "no pref";
      btnDarken.textContent = "Apply dark";
    }
  }

  // Toggle dark mode for current site
  btnDarken.addEventListener("click", async () => {
    if (!currentDomain) return;

    if (currentPref === "dark") {
      // Remove dark mode
      await browser.runtime.sendMessage({
        type: "setDomainPref",
        domain: currentDomain,
        pref: "light"
      });
      currentPref = "light";
      sendToActiveTab({ type: "toggleDark", enabled: false });
    } else {
      // Apply dark mode
      await browser.runtime.sendMessage({
        type: "setDomainPref",
        domain: currentDomain,
        pref: "dark"
      });
      currentPref = "dark";
      sendToActiveTab({ type: "toggleDark", enabled: true });
    }
    updateStatusBadge(currentPref);
    loadDomainList();
  });

  // Reset preference
  btnReset.addEventListener("click", async () => {
    if (!currentDomain) return;
    await browser.runtime.sendMessage({
      type: "removeDomainPref",
      domain: currentDomain
    });
    currentPref = null;
    sendToActiveTab({ type: "toggleDark", enabled: false });
    updateStatusBadge(null);
    loadDomainList();
  });

  // Global toggle
  globalToggle.addEventListener("change", async () => {
    settings.enabled = globalToggle.checked;
    await browser.runtime.sendMessage({ type: "saveSettings", settings });
  });

  // Threshold slider
  thresholdSlider.addEventListener("input", () => {
    thresholdVal.textContent = thresholdSlider.value;
  });
  thresholdSlider.addEventListener("change", async () => {
    settings.brightnessThreshold = parseInt(thresholdSlider.value);
    await browser.runtime.sendMessage({ type: "saveSettings", settings });
  });

  // Load saved domains list
  async function loadDomainList() {
    const { domains } = await browser.runtime.sendMessage({ type: "getAllDomains" });
    const entries = Object.entries(domains);

    domainList.replaceChildren();

    if (entries.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-msg";
      empty.textContent = "No saved preferences yet";
      domainList.appendChild(empty);
      return;
    }

    entries.sort((a, b) => a[0].localeCompare(b[0]));

    for (const [domain, pref] of entries) {
      const li = document.createElement("li");
      li.className = "domain-item";

      const name = document.createElement("span");
      name.className = "domain-name";
      name.textContent = domain;

      const prefEl = document.createElement("span");
      prefEl.className = "domain-pref";
      prefEl.textContent = pref === "dark" ? "🌙 dark" : "☀️ light";

      const removeBtn = document.createElement("button");
      removeBtn.className = "domain-remove";
      removeBtn.title = "Remove";
      removeBtn.textContent = "✕";
      removeBtn.addEventListener("click", async () => {
        await browser.runtime.sendMessage({ type: "removeDomainPref", domain });
        loadDomainList();
        if (domain === currentDomain) {
          currentPref = null;
          updateStatusBadge(null);
        }
      });

      li.append(name, prefEl, removeBtn);
      domainList.appendChild(li);
    }
  }

  loadDomainList();

  // Helpers
  async function sendToActiveTab(msg) {
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (tabs[0]) await browser.tabs.sendMessage(tabs[0].id, msg);
    } catch (e) { /* ignore */ }
  }
});
