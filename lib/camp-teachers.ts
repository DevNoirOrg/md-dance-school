import type { Teacher } from "./content-types.ts";

/*
  A tánctábor tanárai (camp.teachers): a Tanárok lista azonosítói, a kiválasztás sorrendjében.
  Régebben a tanár NEVE került ide — ezért nem lehetett két azonos nevű tanár (pl. ugyanaz a tanár
  két stílussal). A régi, név szerinti bejegyzéseket is felismerjük (az első egyező nevű tanár).
*/

type TeacherRef = Pick<Teacher, "id" | "name">;

/** A bejegyzéshez tartozó tanár (azonosító szerint, vagy a régi bejegyzésnél név szerint). */
export function findCampTeacher<T extends TeacherRef>(entry: string, teachers: T[]): T | undefined {
  return teachers.find((t) => t.id === entry) ?? teachers.find((t) => t.name === entry);
}

/** A tábor tanárai a tábor sorrendjében (a már nem létezők kimaradnak, egy tanár csak egyszer). */
export function campTeachers<T extends TeacherRef>(entries: string[], teachers: T[]): T[] {
  const seen = new Set<string>();
  return entries.flatMap((entry) => {
    const t = findCampTeacher(entry, teachers);
    if (!t || seen.has(t.id)) return [];
    seen.add(t.id);
    return [t];
  });
}

/** A régi (név szerinti) bejegyzéseket azonosítóra cseréli; amit nem talál, változatlanul hagyja. */
export function campTeacherIds(entries: string[], teachers: TeacherRef[]): string[] {
  return entries.map((entry) => findCampTeacher(entry, teachers)?.id ?? entry);
}
