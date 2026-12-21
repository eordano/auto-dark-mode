{
  description = "Auto Dark Mode -- a WebExtension (Firefox and Chromium) that detects bright pages.";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { self, nixpkgs }:
    let
      allSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      genAttrs =
        systems: f:
        builtins.listToAttrs (
          map (s: {
            name = s;
            value = f s;
          }) systems
        );
      forAllSystems = f: genAttrs allSystems f;

      pkgsFor = system: nixpkgs.legacyPackages.${system};
    in
    {
      overlays.default = final: _prev: {
        auto-dark-mode = final.callPackage ./packages/auto-dark-mode.nix { };
        auto-dark-mode-chromium = final.callPackage ./packages/auto-dark-mode.nix {
          target = "chromium";
        };
      };

      packages = forAllSystems (
        system:
        let
          pkgs = pkgsFor system;
          auto-dark-mode = pkgs.callPackage ./packages/auto-dark-mode.nix { };
          auto-dark-mode-chromium = pkgs.callPackage ./packages/auto-dark-mode.nix {
            target = "chromium";
          };
        in
        {
          inherit auto-dark-mode auto-dark-mode-chromium;
          default = auto-dark-mode;
        }
      );

      devShells = forAllSystems (
        system:
        let
          pkgs = pkgsFor system;
        in
        {
          default = pkgs.mkShell {
            name = "auto-dark-mode";
            packages = [
              pkgs.web-ext
              pkgs.zip
              pkgs.jq
              pkgs.nodejs_26
            ];

            shellHook = ''
              cat <<'EOF'
              ─── auto-dark-mode devShell ────────────────────────────
              build .xpi          : nix build .#auto-dark-mode
              build for Chromium  : nix build .#auto-dark-mode-chromium
                                    (unpacked dir + .zip under result/share/chromium/extensions)
              lint extension      : web-ext lint
              run on desktop FF   : web-ext run
              run on Android FF   : web-ext run --target firefox-android \
                                          --android-device <serial>
              ────────────────────────────────────────────────────────
              EOF
            '';
          };
        }
      );

      formatter = forAllSystems (system: (pkgsFor system).nixpkgs-fmt);
    };
}
