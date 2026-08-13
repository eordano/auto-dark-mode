# Auto Dark Mode

A Firefox extension that detects bright pages and offers to apply a dark
mode filter, remembering your choice per domain.

How it works: a content script samples the rendered page brightness in a
worker (`brightness-worker.js`); when a page is bright and the domain has no
saved preference, a small banner offers to darken it. The filter is a CSS
inversion tuned to keep images and media looking right. Decisions are stored
per domain (`storage` permission) and applied instantly on revisit.

## Files

```
manifest.json           MV2 manifest
background.js           per-domain state, banner orchestration
content.js              brightness sampling + filter application
brightness-worker.js    off-main-thread luminance analysis
banner.css / popup.*    banner and toolbar popup UI
packages/auto-dark-mode.nix   Nix build (packages the unsigned .xpi)
flake.nix               dev shell (web-ext) + build
```

## Building

```
nix build .#          # packages the unsigned .xpi
```

The build injects the gecko id from the Nix package's `extensionId`
argument (default `auto-dark-mode@example.com`); pass your own id to
build for a real AMO listing. Linting and signing are manual via
`web-ext` from the dev shell, with your own AMO credentials.
