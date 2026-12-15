// Fastest Top-10 Word Frequency Sprint in Node (make.fun)
//
// Entry point. The implementation lives in main.mjs as plain JavaScript
// (a single-pass byte scan with packed-key hash tables; see that file),
// so this file only loads it. Keeping the code in a .mjs file avoids
// paying the TypeScript type-stripping parse cost on every timed run,
// which the bounty rules explicitly allow: "To keep a main.mjs, add a
// main.ts whose one line is `import './main.mjs';`."
import './main.mjs';
