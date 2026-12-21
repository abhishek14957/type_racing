const test = require("node:test");
const assert = require("node:assert/strict");
const { replayKeys, finishResult } = require("../src/scoring.service");

test("replays correct and backspaced keystrokes", () => {
  const keys = ["a","Backspace","a","b"].map((k, i) => ({ k, t: i * 100 }));
  const result = replayKeys("ab", keys);
  assert.equal(result.correct, 3);
  assert.equal(result.total, 3);
  assert.equal(result.done, true);
});

test("holds position on a wrong key until backspace corrects it", () => {
  const keys = ["a", "x", "b", "Backspace", "b"].map((k, i) => ({ k, t: i * 120 }));
  const result = replayKeys("ab", keys);
  assert.equal(result.cursor, 2);
  assert.equal(result.done, true);
});

test("computes a non-zero finish WPM from replayed keys", () => {
  const keys = Array.from({ length: 100 }, (_, i) => ({ k: "a", t: 200 + i * 120 }));
  const result = finishResult("a".repeat(100), keys, 60000);
  assert.equal(result.grossWpm, 20);
  assert.equal(result.netWpm > 0, true);
});

test("final WPM remains present in race result", () => {
  const keys = Array.from({ length: 100 }, (_, i) => ({ k: "a", t: 200 + i * 120 }));
  const result = finishResult("a".repeat(100), keys, 60000);
  assert.equal(result.netWpm, 20);
});

test("flags constant 30ms bot keys", () => {
  const keys = Array.from({ length: 60 }, (_, i) => ({ k: "a", t: i * 30 }));
  const result = finishResult("a".repeat(60), keys, 1800);
  assert.equal(result.flagged, true);
  assert.equal(result.reasons.includes("LOW_VARIANCE"), true);
});

test("flags paste marker", () => {
  const result = finishResult("hello", [{ k: "__PASTE__", t: 500 }], 1000);
  assert.equal(result.flagged, true);
  assert.equal(result.reasons.includes("PASTE"), true);
});
