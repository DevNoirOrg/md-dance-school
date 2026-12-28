import test from "node:test";
import assert from "node:assert/strict";
import { campTeacherIds, campTeachers } from "../lib/camp-teachers.ts";

const teachers = [
  { id: "a", name: "Lili", style: "Hip-hop" },
  { id: "b", name: "Lili", style: "Heels" }, // ugyanaz a név, más stílus
  { id: "c", name: "Alex", style: "Breaking" },
];

test("tábor tanárai: azonosító szerint, azonos nevű tanárokkal is", () => {
  assert.deepEqual(campTeachers(["b", "c"], teachers).map((t) => t.id), ["b", "c"]);
  // régi, név szerinti bejegyzés: az első egyező nevű tanár; törölt tanár kimarad; egy tanár csak egyszer
  assert.deepEqual(campTeachers(["Alex", "Nincs", "c", "Lili"], teachers).map((t) => t.id), ["c", "a"]);
  assert.deepEqual(campTeacherIds(["Alex", "b", "Nincs"], teachers), ["c", "b", "Nincs"]);
});
