// Retention: a saved lesson or a lesson report that nobody has touched for 12 months is deleted.
//
// "Touched" means saved, played in a room, opened at its link, or (a report) viewed. R2 keeps no "last read"
// time, so each of those writes a small marker object, touched/lessons/<id> or touched/reports/<code>, and its
// upload time is the last touch. A lesson or report is deleted whole: every object that belongs to it, at once.
//
// The privacy page (site/privacy) states this rule; change both together.

export const RETENTION_DAYS_DEFAULT = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface StoredObject {
  key: string;
  uploaded: Date;
}

/** Which lesson or report an object belongs to, or null for anything this rule doesn't cover. */
export function groupOf(key: string): string | null {
  let m = key.match(/^packs\/([^/]+)\.json$/) ?? key.match(/^packs\/([^/]+)\//) ?? key.match(/^tokens\/([^/]+)$/) ?? key.match(/^touched\/lessons\/([^/]+)$/);
  if (m) return `lesson:${m[1]}`;
  m = key.match(/^reports\/([^/]+?)\.(html|seed\.json|token)$/) ?? key.match(/^touched\/reports\/([^/]+)$/);
  if (m) return `report:${m[1]}`;
  return null;
}

export const lessonMarker = (id: string) => `touched/lessons/${id}`;
export const reportMarker = (code: string) => `touched/reports/${code}`;

/** The keys to delete: every object of each lesson or report whose newest object is older than the cut-off. */
export function expiredKeys(objects: StoredObject[], now: Date, retentionDays = RETENTION_DAYS_DEFAULT): { keys: string[]; lessons: number; reports: number } {
  const groups = new Map<string, StoredObject[]>();
  for (const o of objects) {
    const g = groupOf(o.key);
    if (!g) continue;
    const list = groups.get(g) ?? [];
    list.push(o);
    groups.set(g, list);
  }
  const cutoff = now.getTime() - retentionDays * DAY_MS;
  const keys: string[] = [];
  let lessons = 0;
  let reports = 0;
  for (const [g, list] of groups) {
    const last = Math.max(...list.map((o) => o.uploaded.getTime()));
    if (last >= cutoff) continue;
    keys.push(...list.map((o) => o.key));
    if (g.startsWith("lesson:")) lessons += 1;
    else reports += 1;
  }
  return { keys, lessons, reports };
}

/** The scheduled job: list the bucket, delete what has gone untouched too long. Logs counts only, never contents. */
export async function runRetention(bucket: R2Bucket, now: Date, retentionDays: number): Promise<{ deleted: number; lessons: number; reports: number }> {
  const objects: StoredObject[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    for (const o of page.objects) objects.push({ key: o.key, uploaded: o.uploaded });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const { keys, lessons, reports } = expiredKeys(objects, now, retentionDays);
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
  return { deleted: keys.length, lessons, reports };
}
