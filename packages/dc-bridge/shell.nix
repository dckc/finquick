{ pkgs ? import (builtins.getFlake "nixpkgs") { } }:
pkgs.mkShell {
  packages = [
    pkgs.deltachat-rpc-server
    (pkgs.python3.withPackages (p: [ p.deltachat-rpc-client ]))
    pkgs.ffmpeg
    pkgs.whisper-cpp
    pkgs.piper-tts
  ];
}
