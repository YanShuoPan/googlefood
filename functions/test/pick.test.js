import test from "node:test";
import assert from "node:assert/strict";
import { passes, weightedPick, weight, score, SORTS, formatDistance } from "../../public/js/pick.js";

const P = (id, rating, reviews, distance) => ({ id, rating, reviews, distance });

test("front-end passes matches back-end rules", () => {
  const c = { radius: 2000, minRating: 4, minReviews: 100 };
  assert.equal(passes(P("a", 4.2, 150, 500), c), true);
  assert.equal(passes(P("a", 4.2, 150, 2500), c), false);
  assert.equal(passes(P("a", null, 150, 500), c), false);
});

test("weightedPick skips recent picks and favours better places", () => {
  const list = [P("good", 4.8, 2000, 300), P("meh", 3.6, 20, 1800)];
  const counts = { good: 0, meh: 0 };
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2000; i++) counts[weightedPick(list, { rand }).id]++;
  assert.ok(counts.good > counts.meh * 5, JSON.stringify(counts));
  assert.equal(weightedPick(list, { exclude: ["good"], rand }).id, "meh");
  assert.ok(["good", "meh"].includes(weightedPick(list, { exclude: ["good", "meh"], rand }).id));
  assert.equal(weightedPick([]), null);
  assert.ok(weight(P("x", null, 0, null)) > 0);
});

test("best sort does not let a 5.0 with 3 reviews win", () => {
  const list = [P("few", 5.0, 3, 100), P("solid", 4.6, 1500, 100)];
  list.sort(SORTS.best);
  assert.equal(list[0].id, "solid");
  assert.ok(score(P("x", 4.5, 0, 0)) === 4.0);
});

test("formatDistance", () => {
  assert.equal(formatDistance(432), "430 公尺");
  assert.equal(formatDistance(1520), "1.5 公里");
  assert.equal(formatDistance(null), "");
});
