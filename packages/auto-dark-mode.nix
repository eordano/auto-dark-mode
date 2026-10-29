{
  lib,
  stdenvNoCC,
  zip,
  jq,
  extensionId ? "auto-dark-mode@example.com",
}:

let
  manifest = lib.importJSON ../manifest.json;
in
stdenvNoCC.mkDerivation {
  inherit (manifest) version;
  pname = "auto-dark-mode";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../manifest.json
      ../background.js
      ../content.js
      ../brightness-worker.js
      ../popup.js
      ../popup.html
      ../banner.css
      ../icons
    ];
  };

  nativeBuildInputs = [
    zip
    jq
  ];

  dontConfigure = true;

  buildPhase = ''
    runHook preBuild
    jq '.browser_specific_settings.gecko.id = "${extensionId}"' \
       manifest.json > manifest.json.new
    mv manifest.json.new manifest.json

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    dir="$out/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}"
    mkdir -p "$dir"
    zip -X -r "$dir/${extensionId}.xpi" . \
      -x '*.nix' 'flake.lock' 'packages/*' 'result' 'result-*'

    runHook postInstall
  '';

  passthru.addonId = extensionId;

  meta = with lib; {
    inherit (manifest) description;
    homepage = "https://github.com/eordano/auto-dark-mode";
    license = licenses.mit;
    platforms = platforms.all;
    maintainers = [ ];
  };
}
