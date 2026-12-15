# Fastest Top-10 Word Frequency Sprint in Node

[![make.fun · u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/firehorse20/fastest-top-10-word-frequency-node/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/firehorse20/fastest-top-10-word-frequency-node/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

Bounty: https://make.fun/c/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636

An entry for the make.fun "Fastest Top-10 Word Frequency Sprint in Node" bounty. The program reads the single `/input/<id>.in` file, counts every lowercase word, and writes the ten most frequent words with their counts to `/output/<id>.out` — highest count first, ties in ascending lexicographic (byte) order, with a word that begins another coming first.

## How it works

One pass over the raw bytes, no per-word allocation:

- **1–4 letter words** go to direct count arrays indexed by their base-26 value, with a peek fast path for 1–3 letter words.
- **5–12 letter words** are packed exactly into two 32-bit integers (5 bits per letter, `a=1..z=26`, first letter most significant, zero padding) and counted in a custom open-addressing hash table keyed on that exact packed pair, so hash collisions can never merge two different words. Numeric order of the packed pair is lexicographic order, with a prefix word first because padding zeros sort below every letter.
- **Words longer than 12 letters** use a second hash table storing the offset and length of the first occurrence; a probe hit is counted only after every remaining byte matches. Their hash samples the packed pair, the length and every fourth byte — sampling can only cost extra probes, never merge words.

The top ten is selected by a count threshold, then lexicographic tie-breaking on the packed keys, so a 38,400-way tie at the 10th place is resolved by comparing packed integers instead of sorting every word. The input is copied into a zero-padded `Uint8Array` so word scans need no bounds checks, and the tables are sized from the input length so growth is rare.

`main.ts` is the entrypoint the runtime executes (`node main.ts`); it loads `main.mjs`, where the implementation lives as plain JavaScript, avoiding the TypeScript type-stripping parse cost on every timed run.

## Run it

With a test file in `/input` and an `/output` directory present:

```
node main.ts
```

Locally, `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` can point at other directories.

## License

MIT — see `LICENSE`.
