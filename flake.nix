{
  description = "Auto Dark Mode -- a Firefox-for-Android WebExtension that detects bright pages.";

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

      pkgsFor =
        system:
        import nixpkgs {
          inherit system;
          overlays = [ self.overlays.default ];
        };
    in
    {
      overlays.default = final: _prev: {
        auto-dark-mode = final.callPackage ./packages/auto-dark-mode.nix { };
      };

      packages = forAllSystems (
        system:
        let
          pkgs = pkgsFor system;
        in
        {
          auto-dark-mode = pkgs.auto-dark-mode;
          default = pkgs.auto-dark-mode;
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
              pkgs.nodejs
            ];

            shellHook = ''
              cat <<'EOF'
              ─── auto-dark-mode devShell ────────────────────────────
              build .xpi          : nix build .#auto-dark-mode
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
