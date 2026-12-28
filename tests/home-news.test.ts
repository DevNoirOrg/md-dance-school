import { test } from "node:test";
import assert from "node:assert/strict";
import { homeNews } from "../lib/home-news.ts";

const n = (id: string, featured = false) => ({ id, featured });

test("nincs kiemelt: a 4 legfrissebb", () => {
  assert.deepEqual(homeNews([n("a"), n("b"), n("c"), n("d"), n("e")]).map((x) => x.id), ["a", "b", "c", "d"]);
});

test("kiemeltek előre, a maradék helyen a legfrissebbek", () => {
  const list = [n("a"), n("b"), n("c", true), n("d"), n("e", true)];
  assert.deepEqual(homeNews(list).map((x) => x.id), ["c", "e", "a", "b"]);
});

test("4 kiemelt: csak ők", () => {
  const list = [n("a"), n("b", true), n("c", true), n("d", true), n("e", true)];
  assert.deepEqual(homeNews(list).map((x) => x.id), ["b", "c", "d", "e"]);
});

test("kevés hír", () => {
  assert.deepEqual(homeNews([n("a", true)]).map((x) => x.id), ["a"]);
  assert.deepEqual(homeNews([]), []);
});
