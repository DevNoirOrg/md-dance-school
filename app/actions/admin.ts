"use server";

import { randomUUID } from "node:crypto";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getSetting, removeMedia, saveSetting, touch } from "@/lib/admin-data";
import { bodyMediaPaths, sanitizeNewsHtml } from "@/lib/news-html";
import { assertAdmin } from "@/lib/auth";
import { CONTENT_TAG } from "@/lib/content";
import { db } from "@/lib/db";
import { HOME_NEWS_COUNT } from "@/lib/home-news";
import { MEDIA_BUCKET, supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import type { CampContent, CoursesContent, FooterContent, FormOptions, NewsContent, PricesContent, ServicesContent, HeroContent, AboutContent, ScheduleSettings } from "@/lib/content-types";

/*
  Az admin felület összes írási művelete. Mindegyik:
    1) ellenőrzi, hogy admin hívja (assertAdmin),
    2) zod-dal validálja a bemenetet,
    3) ment, naplózza ki módosított (edit_log),
    4) azonnal frissíti a publikus oldalt (updateTag).
*/

export type ActionResult =
  | { ok: true; id?: string; slug?: string; bodyHtml?: string }
  | { ok: false; error: string };

const fail = (error: string): ActionResult => ({ ok: false, error });

async function run(fn: (email: string) => Promise<ActionResult | void>): Promise<ActionResult> {
  try {
    const admin = await assertAdmin();
    const res = await fn(admin.email);
    return res ?? { ok: true };
  } catch (err) {
    if (err instanceof z.ZodError) {
      const first = err.issues[0];
      return fail(first?.message && !first.message.startsWith("Invalid") ? first.message : "Hiányzó vagy hibás mező.");
    }
    console.error("[admin action]", err);
    return fail(err instanceof Error ? err.message : "Ismeretlen hiba történt.");
  }
}

const text = (max = 500, label = "Mező") => z.string().trim().max(max, `${label}: legfeljebb ${max} karakter.`);
const required = (max = 500, label = "Mező") => text(max, label).min(1, `${label}: nem lehet üres.`);
const mediaPath = z
  .string()
  .regex(/^(\/[\w./-]+|(images|videos)\/[\w./-]+)$/, "Érvénytelen fájl.")
  .max(300);
const url = (label = "Link") =>
  z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === "" || /^https?:\/\//.test(v), `${label}: http(s)://-sel kezdődjön.`);
const mark = z.enum(["", "*", "**"]);
const lines = (maxItems: number, maxLen = 120, label = "Sor") => z.array(required(maxLen, label)).max(maxItems);
type TranslationData = string | TranslationData[] | { [key: string]: TranslationData };
const translationValueSchema: z.ZodType<TranslationData> = z.lazy(() =>
  z.union([z.string().max(200_000), z.array(translationValueSchema), z.record(z.string(), translationValueSchema)]),
);
const translationsSchema = z.record(z.string(), translationValueSchema);

// ---------------------------------------------------------------------
//  Feltöltés: egyszer használatos, közvetlen feltöltési link a Storage-ba
// ---------------------------------------------------------------------
const uploadSchema = z.object({
  kind: z.enum(["image", "video"]),
  contentType: z.enum(["image/webp", "image/jpeg", "image/png", "video/mp4"]),
});

export async function createUploadTarget(
  input: z.input<typeof uploadSchema>,
): Promise<{ ok: true; path: string; token: string } | { ok: false; error: string }> {
  try {
    await assertAdmin();
    const { kind, contentType } = uploadSchema.parse(input);
    if (kind === "video" && contentType !== "video/mp4") return { ok: false, error: "Csak MP4 videó tölthető fel." };
    if (kind === "image" && contentType === "video/mp4") return { ok: false, error: "Ez nem kép." };
    const ext = contentType.split("/")[1];
    const path = `${kind}s/${new Date().getFullYear()}/${randomUUID()}.${ext}`;
    const { data, error } = await supabaseAdmin().storage.from(MEDIA_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return { ok: false, error: "Nem sikerült feltöltési linket kérni: " + (error?.message ?? "") };
    return { ok: true, path: data.path, token: data.token };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Hiba a feltöltés előkészítésekor." };
  }
}

// ---------------------------------------------------------------------
//  Hero · Rólunk · Szolgáltatások (egy oldalon, egyben mentődik)
// ---------------------------------------------------------------------
const heroSchema = z.object({
  title: required(40, "Cím"),
  lead: text(300, "Bemutatkozó mondat"),
  imagePath: mediaPath,
});
const aboutSchema = z.object({
  titleLine1: required(60, "Cím 1. sor"),
  titleLine2: text(60, "Cím 2. sor"),
  paragraphs: text(5000, "Bekezdések"),
  imagePath: mediaPath,
  imageAlt: text(200, "Kép leírása"),
});
const servicesSchema = z.object({
  heroTitle: required(40, "Fejléc cím"),
  heroLead: text(300, "Fejléc szöveg"),
  kicker: text(60, "Felső felirat"),
  title: required(120, "Cím"),
  text: text(2000, "Szöveg"),
  highlights: lines(8, 80, "Kiemelés"),
  url: url("Az MD Dance Company oldal címe").refine((v) => v !== "", "Add meg az MD Dance Company oldal címét."),
  buttonLabel: required(60, "Gomb felirata"),
});
const textsSchema = z.object({ hero: heroSchema, about: aboutSchema, services: servicesSchema, en: translationsSchema.optional() });

export async function saveTexts(input: z.input<typeof textsSchema>) {
  return run(async (email) => {
    const { hero, about, services, en } = textsSchema.parse(input);
    const [oldHero, oldAbout] = await Promise.all([getSetting("hero"), getSetting("about")]);
    await saveSetting("hero", { ...hero, en: en?.hero } as HeroContent, email);
    await saveSetting("about", { ...about, en: en?.about } as AboutContent, email);
    await saveSetting("services", { ...services, en: en?.services } as ServicesContent, email);
    await touch("texts", email);
    if (oldHero.imagePath !== hero.imagePath) await removeMedia(oldHero.imagePath);
    if (oldAbout.imagePath !== about.imagePath) await removeMedia(oldAbout.imagePath);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Árak
// ---------------------------------------------------------------------
const pricesSchema = z.object({
  items: z.array(z.object({ name: required(80, "Megnevezés"), price: required(30, "Ár"), note: mark })).max(40),
  notes: z.array(z.object({ mark, text: required(300, "Megjegyzés") })).max(8),
  en: translationsSchema.optional(),
});

export async function savePrices(input: z.input<typeof pricesSchema>) {
  return run(async (email) => {
    await saveSetting("prices", pricesSchema.parse(input) as PricesContent, email);
    await touch("prices", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Tanfolyamok
// ---------------------------------------------------------------------
const coursesSchema = z.object({
  heroTitle: required(60, "Fejléc cím"),
  heroLead: text(300, "Fejléc szöveg"),
  title: required(60, "Cím"),
  intro: text(600, "Bevezető"),
  steps: z.array(z.object({ title: required(80, "Cím"), text: text(1500, "Szöveg") })).max(6),
  styles: z
    .array(z.object({ title: required(60, "Óratípus neve"), text: text(1500, "Szöveg"), teachers: lines(8, 40, "Tanár") }))
    .max(20),
  en: translationsSchema.optional(),
});

export async function saveCourses(input: z.input<typeof coursesSchema>) {
  return run(async (email) => {
    await saveSetting("courses", coursesSchema.parse(input) as CoursesContent, email);
    await touch("courses", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Órarend (termek + órák) — az egész órarend egyben mentődik
// ---------------------------------------------------------------------
const classSchema = z.object({
  id: z.string().uuid().optional(),
  time: required(40, "Időpont"),
  title: required(80, "Óra neve"),
});
const roomSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: required(40, "Terem neve"),
    shortName: required(20, "Terem rövid neve"),
    headings: z.array(required(40, "Oszlopcím")).min(1, "Legalább egy oszlop kell.").max(4, "Legfeljebb 4 oszlop lehet."),
    columns: z.array(z.array(classSchema).max(20)).min(1).max(4),
    en: translationsSchema.optional(),
  })
  .refine((r) => r.headings.length === r.columns.length, "Az oszlopok száma nem egyezik.");
const scheduleSchema = z.object({
  hint: text(160, "Felirat"),
  en: translationsSchema.optional(),
  rooms: z.array(roomSchema).min(1, "Legalább egy terem kell.").max(6),
});

export async function saveSchedule(input: z.input<typeof scheduleSchema>) {
  return run(async (email) => {
    const { hint, rooms, en } = scheduleSchema.parse(input);
    await db().begin(async (tx) => {
      const keepIds = rooms.map((r) => r.id).filter((id): id is string => !!id);
      if (keepIds.length) await tx`delete from mdschool.rooms where id <> all(${keepIds}::uuid[])`;
      else await tx`delete from mdschool.rooms`;
      for (const [sort, room] of rooms.entries()) {
        const id = room.id ?? randomUUID();
        await tx`
          insert into mdschool.rooms (id, name, short_name, column_headings, translations, sort, updated_at, updated_by)
          values (${id}, ${room.name}, ${room.shortName}, ${room.headings}, ${db().json(room.en ?? {})}, ${sort}, now(), ${email})
          on conflict (id) do update set name = excluded.name, short_name = excluded.short_name,
            column_headings = excluded.column_headings, translations = excluded.translations, sort = excluded.sort,
            updated_at = now(), updated_by = excluded.updated_by`;
        // Az órák azonosítója megmarad (a böngészőben épp kiválasztott órák így érvényesek maradnak).
        await tx`delete from mdschool.classes where room_id = ${id}`;
        for (const [col, classes] of room.columns.entries()) {
          for (const [i, c] of classes.entries()) {
            await tx`insert into mdschool.classes (id, room_id, col, sort, time, title)
                     values (${c.id ?? randomUUID()}, ${id}, ${col}, ${i}, ${c.time}, ${c.title})`;
          }
        }
      }
    });
    const old = await getSetting("schedule");
    await saveSetting("schedule", { ...old, hint, en: { ...old.en, hint: en?.hint } } as ScheduleSettings, email);
    await touch("schedule", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Tanárok
// ---------------------------------------------------------------------
const teachersSchema = z.object({
  teachers: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        name: required(40, "Név"),
        style: text(80, "Stílus"),
        imagePath: mediaPath,
        videoUrl: url("Instagram-videó link"),
        en: translationsSchema.optional(),
      }),
    )
    .max(40),
});

export async function saveTeachers(input: z.input<typeof teachersSchema>) {
  return run(async (email) => {
    const { teachers } = teachersSchema.parse(input);
    // Azonos név megengedett (pl. ugyanaz a tanár két stílussal): a tábor a tanárokat azonosítóval tárolja.
    const old = await db()<{ id: string; name: string; image_path: string }[]>`select id, name, image_path from mdschool.teachers`;
    await db().begin(async (tx) => {
      await tx`delete from mdschool.teachers`;
      for (const [sort, t] of teachers.entries()) {
        await tx`insert into mdschool.teachers (id, name, style, image_path, video_url, translations, sort)
                 values (${t.id ?? randomUUID()}, ${t.name}, ${t.style}, ${t.imagePath}, ${t.videoUrl}, ${db().json(t.en ?? {})}, ${sort})`;
      }
    });
    // Átnevezett tanár: a tánctábor régi, név szerinti bejegyzéseiben is átírjuk a nevét.
    const renamed = new Map(
      old.flatMap((o) => {
        const now = teachers.find((t) => t.id === o.id);
        return now && now.name !== o.name ? [[o.name, now.name] as const] : [];
      }),
    );
    if (renamed.size) {
      const camp = await getSetting("camp");
      await saveSetting("camp", { ...camp, teachers: camp.teachers.map((n) => renamed.get(n) ?? n) }, email);
    }
    const kept = new Set(teachers.map((t) => t.imagePath));
    await removeMedia(...old.map((o) => o.image_path).filter((p) => !kept.has(p)));
    await touch("teachers", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Hírek — a szekció címe (főoldal) + az egyes hírek (saját mdschool.news
//  tábla, mindegyik külön menthető/törölhető, saját /hirek/<slug> oldala van)
// ---------------------------------------------------------------------
const newsTitleSchema = z.object({ title: required(60, "Cím"), en: translationsSchema.optional() });

export async function saveNewsTitle(input: z.input<typeof newsTitleSchema>) {
  return run(async (email) => {
    await saveSetting("news", newsTitleSchema.parse(input) as NewsContent, email);
    await touch("news", email);
    updateTag(CONTENT_TAG);
  });
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 90) || "hir"
  );
}

/** Egyedi webcím: a megadott vagy a címből képzett slug, ütközés esetén -2, -3… */
async function uniqueNewsSlug(wanted: string, title: string, ownId: string | undefined) {
  const base = (wanted || slugify(title)).slice(0, 90).replace(/-+$/, "");
  const rows = await db()<{ slug: string }[]>`
    select slug from mdschool.news where (slug = ${base} or slug like ${base + "-%"})
      and (${ownId ?? null}::uuid is null or id <> ${ownId ?? null}::uuid)`;
  const taken = new Set(rows.map((r) => r.slug));
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

const newsSchema = z.object({
  id: z.string().uuid().optional(),
  publishedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Adj meg egy dátumot."),
  slug: z
    .string()
    .trim()
    .max(100, "Webcím: legfeljebb 100 karakter.")
    .refine((v) => v === "" || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v), "Webcím: csak kisbetű, szám és kötőjel."),
  title: required(160, "Cím"),
  excerpt: text(400, "Rövid szöveg"),
  bodyHtml: z.string().max(200_000, "A hír szövege túl hosszú."),
  imagePath: mediaPath.nullable(),
  imageAlt: text(200, "Kép leírása"),
  placeholderLabel: text(30, "Helyőrző felirat"),
  format: z.enum(["landscape", "portrait"]),
  featured: z.boolean().default(false),
  en: z.object({
    title: text(160, "English title"),
    excerpt: text(400, "English short text"),
    bodyHtml: z.string().max(200_000, "The English news content is too long."),
    imageAlt: text(200, "English image description"),
    placeholderLabel: text(30, "English placeholder label"),
  }).partial().optional(),
});

export async function saveNews(input: z.input<typeof newsSchema>) {
  return run(async (email) => {
    const n = newsSchema.parse(input);
    const body = sanitizeNewsHtml(n.bodyHtml);
    const translatedBody = sanitizeNewsHtml(n.en?.bodyHtml ?? "");
    let oldImage: string | null = null;
    let oldBody = "";
    let id = n.id;
    const slug = await uniqueNewsSlug(n.slug, n.title, id);
    if (n.featured) {
      const [{ count }] = await db()<{ count: number }[]>`
        select count(*)::int as count from mdschool.news
        where featured and (${id ?? null}::uuid is null or id <> ${id ?? null}::uuid)`;
      if (count >= HOME_NEWS_COUNT)
        return fail(`Legfeljebb ${HOME_NEWS_COUNT} hír lehet kiemelt, előbb vegyél ki egyet.`);
    }
    if (id) {
      const [old] = await db()<{ image_path: string | null; body_html: string; translations: { bodyHtml?: string } }[]>`
        select image_path, body_html, translations from mdschool.news where id = ${id}`;
      if (!old) return fail("Ez a hír időközben törölve lett.");
      oldImage = old.image_path;
      oldBody = `${old.body_html}\n${old.translations?.bodyHtml ?? ""}`;
      await db()`update mdschool.news set published_on = ${n.publishedOn}, slug = ${slug}, title = ${n.title},
        excerpt = ${n.excerpt}, body_html = ${body}, image_path = ${n.imagePath}, image_alt = ${n.imageAlt || null},
        placeholder_label = ${n.placeholderLabel}, format = ${n.format}, featured = ${n.featured}, translations = ${db().json({ ...n.en, bodyHtml: translatedBody })},
        updated_at = now(), updated_by = ${email} where id = ${id}`;
    } else {
      id = randomUUID();
      await db()`insert into mdschool.news
        (id, published_on, slug, title, excerpt, body_html, image_path, image_alt, placeholder_label, format, featured, translations, updated_by)
        values (${id}, ${n.publishedOn}, ${slug}, ${n.title}, ${n.excerpt}, ${body}, ${n.imagePath},
          ${n.imageAlt || null}, ${n.placeholderLabel}, ${n.format}, ${n.featured}, ${db().json({ ...n.en, bodyHtml: translatedBody })}, ${email})`;
    }
    if (oldImage && oldImage !== n.imagePath) await removeMedia(oldImage);
    // a szövegből kikerült feltöltött képek törlése
    const kept = new Set(bodyMediaPaths(body));
    for (const p of bodyMediaPaths(oldBody)) if (!kept.has(p)) await removeMedia(p);
    await touch("news", email);
    updateTag(CONTENT_TAG);
    return { ok: true, id, slug, bodyHtml: body };
  });
}

export async function deleteNews(id: string) {
  return run(async (email) => {
    const rows = await db()<{ image_path: string | null; body_html: string; translations: { bodyHtml?: string } }[]>`
      delete from mdschool.news where id = ${z.string().uuid().parse(id)} returning image_path, body_html, translations`;
    await removeMedia(rows[0]?.image_path);
    for (const p of bodyMediaPaths(rows[0]?.body_html ?? "")) await removeMedia(p);
    for (const p of bodyMediaPaths(rows[0]?.translations?.bodyHtml ?? "")) await removeMedia(p);
    await touch("news", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Tánctábor
// ---------------------------------------------------------------------
const campSchema = z.object({
  badge: text(80, "Jelvény"),
  title: required(60, "Cím"),
  lead: text(600, "Bevezető"),
  sub: text(600, "Második bekezdés"),
  reelPath: mediaPath.nullable(),
  prices: z
    .array(z.object({ emoji: text(8, "Emoji"), name: required(60, "Jegytípus"), price: required(30, "Ár"), until: text(60, "Elérhető") }))
    .max(10),
  priceIncludes: text(1000, "Az ár tartalmazza"),
  priceExcludes: text(500, "Az ár nem tartalmazza"),
  turnusok: z
    .array(
      z.object({
        id: required(20, "Turnus azonosító").regex(/^[\w-]+$/, "Turnus azonosító: csak betű, szám, kötőjel."),
        label: required(40, "Turnus neve"),
        dates: required(40, "Dátum"),
        days: text(60, "Napok"),
        closed: z.boolean(),
        status: text(60, "Állapot"),
      }),
    )
    .min(1, "Legalább egy turnus kell.")
    .max(10),
  paymentMethods: lines(10, 800, "Befizetési mód"),
  meetingText: text(200, "Találkozó szöveg"),
  meetingTime: text(40, "Találkozó időpont"),
  endText: text(600, "Zárás"),
  locationName: text(120, "Helyszín"),
  locationAddress: text(160, "Cím"),
  importantText: text(1500, "Fontos tudnivaló"),
  applyText: text(1500, "Jelentkezési lehetőség"),
  teachers: lines(20, 40, "Tanár"),
  teacherRole: text(40, "Tanárok felirata"),
  form: z.object({
    shirtSizes: lines(12, 20, "Pólóméret").min(1, "Legalább egy pólóméret kell."),
    payments: lines(12, 80, "Fizetési mód").min(1, "Legalább egy fizetési mód kell."),
    sources: lines(15, 80, "Honnan hallott").min(1, "Legalább egy „honnan hallott” opció kell."),
    fillers: lines(10, 80, "Kitöltő").min(1, "Legalább egy kitöltő opció kell."),
  }),
  en: translationsSchema.optional(),
});

export async function saveCamp(input: z.input<typeof campSchema>) {
  return run(async (email) => {
    const value = campSchema.parse(input) as CampContent;
    const ids = value.turnusok.map((t) => t.id);
    if (new Set(ids).size !== ids.length) return fail("Két turnusnak nem lehet ugyanaz az azonosítója.");
    const old = await getSetting("camp");
    await saveSetting("camp", value, email);
    await touch("camp", email);
    if (old.reelPath !== value.reelPath) await removeMedia(old.reelPath);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Jelentkezési űrlap opciói
// ---------------------------------------------------------------------
const formOptionsSchema = z.object({
  experience: lines(12, 80, "Opció").min(1, "Legalább egy „Táncoltál már?” opció kell."),
  start: lines(12, 80, "Opció").min(1, "Legalább egy „Mikortól kezdenél?” opció kell."),
  en: translationsSchema.optional(),
});

export async function saveFormOptions(input: z.input<typeof formOptionsSchema>) {
  return run(async (email) => {
    await saveSetting("form_options", formOptionsSchema.parse(input) as FormOptions, email);
    await touch("form_options", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Lábléc
// ---------------------------------------------------------------------
const footerSchema = z.object({
  email: z
    .string()
    .trim()
    .max(120)
    .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v), "Érvénytelen e-mail cím."),
  phone: text(40, "Telefonszám"),
  addressLabel: text(60, "Cím felirata"),
  address: text(400, "Cím"),
  socials: z.array(z.object({ label: z.enum(["Instagram", "Facebook", "YouTube", "TikTok"]), href: url() })).max(4),
  en: translationsSchema.optional(),
});

export async function saveFooter(input: z.input<typeof footerSchema>) {
  return run(async (email) => {
    await saveSetting("footer", footerSchema.parse(input) as FooterContent, email);
    await touch("footer", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Adatkezelési tájékoztató
// ---------------------------------------------------------------------
export async function savePrivacy(input: { text: string }) {
  return run(async (email) => {
    const value = z.object({ text: text(50000, "Szöveg") }).parse(input);
    await saveSetting("privacy", value, email);
    await touch("privacy", email);
    updateTag(CONTENT_TAG);
  });
}

// ---------------------------------------------------------------------
//  Jelentkezések (órák és tánctábor)
// ---------------------------------------------------------------------
const kindSchema = z.enum(["orak", "tabor"]);
const statusSchema = z.enum(["uj", "felvettuk", "elutasitva", "archivalt"]);

export async function setApplicationStatus(kind: "orak" | "tabor", id: string, status: z.input<typeof statusSchema>) {
  return run(async (email) => {
    const s = statusSchema.parse(status);
    const appId = z.string().uuid().parse(id);
    if (kindSchema.parse(kind) === "tabor") {
      await db()`update mdschool.camp_applications set status = ${s}, status_updated_at = now(), status_updated_by = ${email} where id = ${appId}`;
    } else {
      await db()`update mdschool.applications set status = ${s}, status_updated_at = now(), status_updated_by = ${email} where id = ${appId}`;
    }
  });
}

export async function saveApplicationNote(kind: "orak" | "tabor", id: string, note: string) {
  return run(async () => {
    const n = text(2000, "Megjegyzés").parse(note);
    const appId = z.string().uuid().parse(id);
    if (kindSchema.parse(kind) === "tabor") {
      await db()`update mdschool.camp_applications set admin_note = ${n} where id = ${appId}`;
    } else {
      await db()`update mdschool.applications set admin_note = ${n} where id = ${appId}`;
    }
  });
}

export async function deleteApplication(kind: "orak" | "tabor", id: string) {
  return run(async () => {
    const appId = z.string().uuid().parse(id);
    if (kindSchema.parse(kind) === "tabor") await db()`delete from mdschool.camp_applications where id = ${appId}`;
    else await db()`delete from mdschool.applications where id = ${appId}`;
  });
}

// ---------------------------------------------------------------------
//  Adminok
// ---------------------------------------------------------------------
export async function addAdmin(emailInput: string) {
  return run(async () => {
    const email = z.string().trim().toLowerCase().email("Érvénytelen e-mail cím.").parse(emailInput);
    await db()`insert into mdschool.admins (email) values (${email}) on conflict do nothing`;
  });
}

export async function removeAdmin(emailInput: string) {
  return run(async (me) => {
    const email = z.string().trim().toLowerCase().parse(emailInput);
    if (email === me) return fail("Saját magadat nem tudod eltávolítani.");
    const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from mdschool.admins`;
    if (n <= 1) return fail("Az utolsó admint nem lehet eltávolítani.");
    await db()`delete from mdschool.admins where email = ${email}`;
  });
}

// ---------------------------------------------------------------------
//  Kijelentkezés
// ---------------------------------------------------------------------
export async function signOut() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect("/admin/belepes");
}
