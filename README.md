# Auto Dark Mode

A Firefox and Chromium extension that detects bright pages and offers to apply a dark
mode filter, remembering your choice per domain.

How it works: the background script screenshots the tab and measures its
average luminance (a content script samples computed backgrounds where a
screenshot is refused); when a page is bright and the domain has no saved
preference, a small banner offers to darken it. The filter is a CSS
inversion tuned to keep images and media looking right. Decisions are stored
per domain (`storage` permission) and applied instantly on revisit.

## Files

```
manifest.json           MV2 manifest (rewritten to MV3 for the Chromium build)
background.js           per-domain state; decides what each sender may do
content.js              brightness sampling, filter application, the banner
popup.*                 toolbar popup UI
tests/                  node --test suites (nix flake check)
packages/auto-dark-mode.nix   Nix build (packages the unsigned .xpi)
flake.nix               dev shell (web-ext) + build
```

## Trust boundaries

The content script runs inside every page, so the background treats it as
the least trusted sender. A content script may read the settings, measure its
own tab, and read or record the preference of the page it runs in; the host
comes from the sender's URL, never from the message. Listing every saved
domain, saving settings and removing preferences are for the extension's own
pages, recognized by URL (Firefox for Android opens the popup as a tab).
Preferences must be `dark` or `light` and settings are validated.

The banner is built in a closed shadow root and its buttons act only on
trusted clicks, so a page cannot read or drive it; the properties a page could
use to hide it under a lure are set inline with `!important`. Its stylesheet
is inlined in `content.js` instead of being a web-accessible resource, which
would expose the extension's internal UUID to every page. This is the class
of bug in uBlock Origin's 2026 element-picker UXSS
(<https://iter.ca/post/ubo-uxss/>), where a site drove a privileged
extension page and injected a filter through an unvalidated field.

## Building

```
nix build .#                         # packages the unsigned .xpi for Firefox
nix build .#auto-dark-mode-chromium  # unpacked MV3 directory + .zip for Chromium
```

The Chromium build rewrites the manifest to Manifest V3 (`action`, a
background `service_worker`, `host_permissions`) and renders the SVG icon to
the PNG sizes Chromium accepts. Load `result/share/chromium/extensions/auto-dark-mode`
with "Load unpacked" at `chrome://extensions`, or upload the `.zip` to the Web
Store. The manifest carries the public key in `packages/chromium-key.pub`, so
the extension id is `odojjklhgknffcjblkgkgcfnhbhdgmbg` wherever it is loaded
from and per-domain preferences survive a rebuild.

The build injects the gecko id from the Nix package's `extensionId`
argument (default `auto-dark-mode@example.com`); pass your own id to
build for a real AMO listing. Linting and signing are manual via
`web-ext` from the dev shell, with your own AMO credentials.
