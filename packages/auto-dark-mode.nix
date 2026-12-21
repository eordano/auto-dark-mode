{
  lib,
  stdenvNoCC,
  zip,
  jq,
  resvg,
  nodejs,
  target ? "firefox",
  extensionId ? "auto-dark-mode@example.com",
}:

assert lib.elem target [
  "firefox"
  "chromium"
];

let
  manifest = lib.importJSON ../manifest.json;
  firefox = target == "firefox";
  chromiumKey = lib.fileContents ./chromium-key.pub;
  chromiumId = "odojjklhgknffcjblkgkgcfnhbhdgmbg";
  pngSizes = [
    16
    32
    48
    128
  ];
  iconsJson = builtins.toJSON (
    lib.listToAttrs (
      map (s: {
        name = toString s;
        value = "icons/icon-${toString s}.png";
      }) pngSizes
    )
  );
in
stdenvNoCC.mkDerivation (finalAttrs: {
  inherit (manifest) version;
  pname = "auto-dark-mode" + lib.optionalString (!firefox) "-${target}";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../manifest.json
      ../background.js
      ../content.js
      ../popup.js
      ../popup.html
      ../icons
      ../tests
    ];
  };

  nativeBuildInputs = [
    zip
    jq
  ]
  ++ lib.optional (!firefox) resvg;

  dontConfigure = true;

  doCheck = true;
  nativeCheckInputs = [ nodejs ];
  checkPhase = ''
    runHook preCheck
    node --test tests/*.test.mjs
    runHook postCheck
  '';
  preInstall = "rm -r tests";

  buildPhase =
    if firefox then
      ''
        runHook preBuild
        jq '.browser_specific_settings.gecko.id = "${extensionId}"' \
           manifest.json > manifest.json.new
        mv manifest.json.new manifest.json
        runHook postBuild
      ''
    else
      ''
        runHook preBuild
        for s in ${toString pngSizes}; do
          resvg -w "$s" -h "$s" icons/icon-48.svg "icons/icon-$s.png"
        done
        rm icons/icon-48.svg
        jq --argjson icons '${iconsJson}' --arg key '${chromiumKey}' '
          .manifest_version = 3
          | .action = .browser_action | del(.browser_action)
          | .background = { service_worker: "background.js" }
          | .host_permissions = ["<all_urls>"]
          | .permissions -= ["<all_urls>"]
          | del(.browser_specific_settings)
          | .minimum_chrome_version = "99"
          | .icons = $icons
          | .action.default_icon = $icons
          | .key = $key
        ' manifest.json > manifest.json.new
        mv manifest.json.new manifest.json
        runHook postBuild
      '';

  installPhase =
    if firefox then
      ''
        runHook preInstall
        dir="$out/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}"
        mkdir -p "$dir"
        zip -X -r "$dir/${extensionId}.xpi" . \
          -x '*.nix' 'flake.lock' 'packages/*' 'result' 'result-*'
        runHook postInstall
      ''
    else
      ''
        runHook preInstall
        dir="$out/share/chromium/extensions/auto-dark-mode"
        mkdir -p "$dir"
        cp -r . "$dir"
        (cd "$dir" && zip -X -r "$out/share/chromium/extensions/auto-dark-mode.zip" .)
        runHook postInstall
      '';

  passthru = {
    inherit target;
  }
  // lib.optionalAttrs firefox { addonId = extensionId; }
  // lib.optionalAttrs (!firefox) {
    extensionId = chromiumId;
    unpacked = "${finalAttrs.finalPackage}/share/chromium/extensions/auto-dark-mode";
  };

  meta = with lib; {
    inherit (manifest) description;
    homepage = "https://github.com/eordano/auto-dark-mode";
    license = licenses.mit;
    platforms = platforms.all;
    maintainers = [ ];
  };
})
