{
  description = "Effect daemons: the daemon spec and conformance suite, and the process, socket and cluster media.";

  nixConfig = {
    extra-substituters = "https://nix.systemfsoftware.com";
    extra-trusted-public-keys = "nix-cache-1:wXA8I4DayNW9q6enUyQA/P/nT38pGSTLt374t3gsn7M=";
  };

  inputs = {
    core.url = "github:systemfsoftware/systemfsoftware/15b4d2ab1e2af0a154fad2b9af7bd1f6449b3606";
    nixpkgs.follows = "core/nixpkgs";
    pnpm-release-management.url = "github:systemfsoftware/pnpm-release-management";
    dprint.url = "github:systemfsoftware/dprint";
  };

  outputs = { self, nixpkgs, core, pnpm-release-management, dprint }:
    let
      lib = nixpkgs.lib;
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forEachSystem = fn: lib.genAttrs systems (system: fn nixpkgs.legacyPackages.${system});

      # This repository's own packages, packed as tarballs for the release workflow to publish to npm.
      # Consumers install `@systemfsoftware/*` from the npm registry, never from these outputs.
      workspaceOf = pkgs:
        pnpm-release-management.lib.mkPnpmWorkspacePackages {
          inherit pkgs;
          src = self;
          pname = "effect-daemon";
          pnpm = pkgs.pnpm_12;
        };
    in
    {
      packages = forEachSystem workspaceOf;

      devShells = forEachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            dprint.packages.${pkgs.stdenv.hostPlatform.system}.default
            pkgs.nodejs_26
            pkgs.pnpm_12
          ];
        };
      });
    };
}
