/**
 * Runs before every route module and library (see index.ts): the moment the bundle starts, for the
 * start-up timing in the performance check (features/perf/startup.ts).
 */
(globalThis as { __launch?: { jsStart: number } }).__launch = { jsStart: Date.now() };
