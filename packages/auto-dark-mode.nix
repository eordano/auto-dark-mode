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

  src = lib.cleanSourceWith {
    src = ../.;
    filter =
      path: type:
      let
        base = baseNameOf path;
      in
      type == "directory"
      || base == "manifest.json"
      || lib.hasSuffix ".js" base
      || lib.hasSuffix ".css" base
      || lib.hasSuffix ".html" base
      || lib.hasSuffix ".svg" base
      || lib.hasSuffix ".png" base;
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

    mkdir -p $out
    zip -X -r $out/auto-dark-mode-${manifest.version}.xpi . \
      -x '*.nix' 'flake.lock' 'packages/*' 'result' 'result-*'

    runHook postInstall
  '';

  meta = with lib; {
    inherit (manifest) description;
    homepage = "https://github.com/eordano/auto-dark-mode";
    license = licenses.mit;
    platforms = platforms.all;
    maintainers = [ ];
  };
}
