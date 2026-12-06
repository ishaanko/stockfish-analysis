# stockfish-analysis

Lichess-style game review (eval graph, accuracy, blunders) powered by the Stockfish that ships inside Stockfish.app from the Mac App Store.

## Run

Needs macOS, Stockfish.app in `/Applications`, and [Bun](https://bun.sh).

```sh
bun install
bun start
```

Open http://localhost:3434, paste a PGN or FEN, hit Analyze.

On first run the engine binary is copied out of the app into `.engine/` and re-signed, because the App Store build refuses to run outside its sandbox. The app itself is not modified.

Options: `PORT` (default 3434), `HASH_MB` (default 2048), `STOCKFISH_APP` (path to the app's `Contents`).

Keys: `←` `→` step, `↑` `↓` start/end, `n` `p` next/previous error, `f` flip, `a` arrows, `c` copy FEN, `Esc` leave a previewed line.
