import assert from "node:assert/strict";
import test from "node:test";
import { alternateLocalePath } from "../lib/i18n.ts";
import { localizeRooms } from "../lib/localize.ts";
import { applyTranslationDraft, localize, missingTranslationCount, translationDraft, translationFields } from "../lib/localize.ts";

test("English translations fall back to Hungarian for empty fields", () => {
  assert.deepEqual(
    localize({ title: "Magyar cím", description: "Magyar leírás", en: { title: "English title", description: "" } }, "en"),
    { title: "English title", description: "Magyar leírás" },
  );
});

test("language switch maps the camp and news routes to their language pairs", () => {
  assert.equal(alternateLocalePath("/tanctabor", "hu"), "/en/camp");
  // az előre generált főoldalon a pathname „/index” (nem „/”)
  assert.equal(alternateLocalePath("/index", "hu"), "/en");
  assert.equal(alternateLocalePath("/", "hu"), "/en");
  assert.equal(alternateLocalePath("/en/index", "en"), "/");
  assert.equal(alternateLocalePath("/en", "en"), "/");
  assert.equal(alternateLocalePath("/en/camp", "en"), "/tanctabor");
  assert.equal(alternateLocalePath("/hirek/workshop", "hu"), "/en/news/workshop");
  assert.equal(alternateLocalePath("/en/news/workshop", "en"), "/hirek/workshop");
});

test("translation editor only includes translatable content fields", () => {
  const value = {
    key: "internal-key",
    title: "Magyar cím",
    price: "20 000 Ft",
    emoji: "🎟",
    socials: [{ label: "Instagram", href: "https://instagram.com/example" }],
    items: [{ name: "Havi bérlet", note: "*" }],
    en: {},
  };

  assert.deepEqual(
    translationFields(value).map((field) => field.path),
    [["title"], ["items", 0, "name"]],
  );
  assert.equal(missingTranslationCount(value), 2);
});

test("translation draft preserves structure and only updates English content", () => {
  const value = {
    title: "Magyar cím",
    imagePath: "/hero.jpg",
    items: [{ name: "Első", price: "20 000 Ft" }],
    en: { title: "English title", items: [{ name: "" }] },
  };
  const draft = translationDraft(value);
  assert.deepEqual(draft, {
    title: "English title",
    imagePath: "/hero.jpg",
    items: [{ name: "", price: "20 000 Ft" }],
  });

  const updated = applyTranslationDraft(value, {
    ...draft,
    title: "Updated title",
    imagePath: "/ignored.jpg",
    items: [{ name: "First", price: "ignored" }],
  });
  assert.deepEqual(updated, {
    ...value,
    en: { title: "Updated title", items: [{ name: "First" }] },
  });
});

test("órarend angolul: az órarend-szerkesztő alakjában mentett fordítás (headings + columns[][]) is látszik", () => {
  const room = {
    id: "r1", name: "Nagy terem", shortName: "Nagy",
    columns: [
      { heading: "Hétfő", classes: [{ id: "c1", time: "17:00", title: "Kezdő hip-hop" }, { id: "c2", time: "18:00", title: "Haladó" }] },
      { heading: "Szerda", classes: [{ id: "c3", time: "19:00", title: "Heels" }] },
    ],
    en: { name: "Big room", headings: ["Monday", ""], columns: [[{ title: "Beginner hip-hop" }, { title: "" }], [{ title: "Heels EN" }]] },
  };
  const [en] = localizeRooms([room as never], "en");
  assert.equal(en.name, "Big room");
  assert.deepEqual(en.columns.map((c) => c.heading), ["Monday", "Szerda"]); // üres fordítás → magyar marad
  assert.deepEqual(en.columns.flatMap((c) => c.classes.map((x) => x.title)), ["Beginner hip-hop", "Haladó", "Heels EN"]);
  assert.equal(en.columns[0].classes[0].time, "17:00");
  // a régi (oldal-alakú) fordítás is működik
  const [old] = localizeRooms([{ ...room, en: { columns: [{ heading: "Mon", classes: [{ title: "Beg" }] }] } } as never], "en");
  assert.equal(old.columns[0].heading, "Mon");
  assert.equal(old.columns[0].classes[0].title, "Beg");
});
