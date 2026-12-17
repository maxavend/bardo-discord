#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d "${TMPDIR:-/tmp}/bardo-montaje.XXXXXX")
dest=$(cd .. && pwd)
cp film.mm score.cpp gpu.metal compile export first.png main.png check.png logotype.png "$work/"
cd "$work"
bash compile
clang++ -std=c++17 -O2 score.cpp -o song
./song | ffmpeg -hide_banner -loglevel error -f s16le -ar 48000 -ac 2 -i - -af 'aecho=0.88:0.93:72|375:0.13|0.21' -b:a 192k -y song.m4a
bash export render "$dest"
