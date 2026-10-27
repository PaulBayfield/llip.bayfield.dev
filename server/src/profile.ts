// Someone's profile, built from what they did on Llip: their reviews (a review is a visit), the words
// in their comments, the places they added and their to-do list. Shown in Settings → Profile and
// handed to assistants through the MCP endpoint (see mcp.ts).

import { sql } from "./db.ts";
import { getUser } from "./users.ts";

const DAY_MS = 24 * 60 * 60_000;

/** Words too common to say anything about someone's taste (English and French). */
const STOPWORDS = new Set(
  `the and for but not you your are was were with this that these those have has had its it's there their they them then than
  from into onto over just very really too also all any some much more most get got go going went can could would should will
  one two out about after before when what which who how why here where only even still again best good great nice place
  les des une un est pas pour que qui dans sur avec mais par plus tout tous très trop bien bon bonne aux ces ses son sa
  elle il ils elles nous vous leur leurs sont été être avoir fait faire comme aussi encore déjà là où quand alors donc
  car même peu chez cette cet entre sans sous lieu endroit`.split(/\s+/),
);

/** The most frequent meaningful words in some comments. */
function keywords(comments: string[], max = 15) {
  const counts = new Map<string, number>();
  for (const comment of comments) {
    // Each word counts once per comment, so one long rant doesn't drown the rest.
    const words = new Set(comment.toLowerCase().match(/[\p{L}][\p{L}'-]{2,}/gu) ?? []);
    for (const w of words) if (!STOPWORDS.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, n]) => n > 1 || comments.length < 10)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([word, count]) => ({ word, count }));
}

export type Profile = NonNullable<Awaited<ReturnType<typeof buildProfile>>>;

/**
 * Everything Llip knows about someone's taste. `self` adds what only they see: their custom
 * instructions for the assistant.
 */
export async function buildProfile(userId: string, self: boolean) {
  const user = await getUser(userId);
  if (!user) return null;
  const id = user.id;

  const [[counts], ratings, categories, todoCategories, prices, activity, best, worst, recent, comments] = await Promise.all([
    sql<
      {
        placesAdded: number;
        visits: number;
        comments: number;
        averageRating: number | null;
        comparedToFriends: number | null;
        firstVisit: Date | null;
        lastVisit: Date | null;
        visitsLast30Days: number;
        todoOpen: number;
        todoDone: number;
      }[]
    >`
      SELECT
        (SELECT count(*)::int FROM places WHERE created_by = ${id}) AS places_added,
        (SELECT count(*)::int FROM reviews WHERE user_id = ${id}) AS visits,
        (SELECT count(*)::int FROM reviews WHERE user_id = ${id} AND comment <> '') AS comments,
        (SELECT round(avg(rating)::numeric, 2)::float FROM reviews WHERE user_id = ${id}) AS average_rating,
        -- How much higher (or lower) they rate than the others did, on the same places.
        (SELECT round(avg(r.rating - o.avg)::numeric, 2)::float
           FROM reviews r
           JOIN LATERAL (SELECT avg(x.rating) AS avg FROM reviews x WHERE x.place_id = r.place_id AND x.user_id <> r.user_id HAVING count(*) > 0) o ON true
          WHERE r.user_id = ${id}) AS compared_to_friends,
        (SELECT min(created_at) FROM reviews WHERE user_id = ${id}) AS first_visit,
        (SELECT max(created_at) FROM reviews WHERE user_id = ${id}) AS last_visit,
        (SELECT count(*)::int FROM reviews WHERE user_id = ${id} AND created_at > now() - interval '30 days') AS visits_last_30_days,
        -- Saved and rated since: done; saved only: still to do (as on the to-do page).
        (SELECT count(*)::int FROM saves s WHERE s.user_id = ${id}
            AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = s.place_id AND r.user_id = s.user_id)) AS todo_open,
        (SELECT count(*)::int FROM saves s WHERE s.user_id = ${id}
            AND EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = s.place_id AND r.user_id = s.user_id)) AS todo_done`,
    sql<{ stars: number; count: number }[]>`
      SELECT ceil(rating)::int AS stars, count(*)::int AS count FROM reviews WHERE user_id = ${id} GROUP BY 1`,
    sql<{ category: string; visits: number; averageRating: number }[]>`
      SELECT p.category, count(*)::int AS visits, round(avg(r.rating)::numeric, 2)::float AS average_rating
      FROM reviews r JOIN places p ON p.id = r.place_id
      WHERE r.user_id = ${id}
      GROUP BY p.category
      ORDER BY visits DESC, average_rating DESC`,
    sql<{ category: string; count: number }[]>`
      SELECT p.category, count(*)::int AS count
      FROM saves s JOIN places p ON p.id = s.place_id
      WHERE s.user_id = ${id} AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = s.place_id AND r.user_id = s.user_id)
      GROUP BY p.category
      ORDER BY count DESC`,
    sql<{ price: number; visits: number; averageRating: number }[]>`
      SELECT p.price, count(*)::int AS visits, round(avg(r.rating)::numeric, 2)::float AS average_rating
      FROM reviews r JOIN places p ON p.id = r.place_id
      WHERE r.user_id = ${id} AND p.price IS NOT NULL
      GROUP BY p.price
      ORDER BY p.price`,
    sql<{ month: string; visits: number }[]>`
      SELECT to_char(m, 'YYYY-MM') AS month,
             (SELECT count(*)::int FROM reviews r WHERE r.user_id = ${id} AND date_trunc('month', r.created_at) = m) AS visits
      FROM generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m`,
    reviewed(id, sql`ORDER BY r.rating DESC, r.updated_at DESC LIMIT 5`),
    reviewed(id, sql`AND r.rating <= 3 ORDER BY r.rating, r.updated_at DESC LIMIT 3`),
    reviewed(id, sql`AND r.comment <> '' ORDER BY r.updated_at DESC LIMIT 10`),
    sql<{ comment: string }[]>`SELECT comment FROM reviews WHERE user_id = ${id} AND comment <> '' ORDER BY updated_at DESC LIMIT 500`,
  ]);

  const pricedVisits = prices.reduce((n, p) => n + p.visits, 0);
  return {
    user: { id, name: user.name || id, role: user.role, memberSince: user.createdAt, lastSeen: user.lastSeenAt },
    stats: {
      ...counts,
      /** Visits by star rating, 1 to 5 (half stars round up). */
      ratings: [1, 2, 3, 4, 5].map((stars) => ({ stars, count: ratings.find((r) => r.stars === stars)?.count ?? 0 })),
      /** Visits per month over the last year, oldest first. */
      activity,
      todo: { open: counts.todoOpen, done: counts.todoDone, byCategory: todoCategories },
    },
    taste: {
      categories,
      prices,
      /** 1 (€) to 4 (€€€€), over the visits to places with a known price. */
      averagePrice: pricedVisits ? Math.round((prices.reduce((n, p) => n + p.price * p.visits, 0) / pricedVisits) * 10) / 10 : null,
      favourites: best,
      leastLiked: worst,
      /** What they talk about, from their comments. */
      keywords: keywords(comments.map((c) => c.comment)),
      recentComments: recent.filter((r) => r.comment),
    },
    ...(self ? { instructions: user.instructions } : {}),
  };
}

/** Someone's reviews with their places, in the order and limit given. */
function reviewed(userId: string, tail: ReturnType<typeof sql>) {
  return sql<{ placeId: string; name: string; category: string; price: number | null; address: string; rating: number; comment: string; visitedAt: Date }[]>`
    SELECT p.id::text AS place_id, p.name, p.category, p.price, p.address, r.rating, r.comment, r.created_at AS visited_at
    FROM reviews r JOIN places p ON p.id = r.place_id
    WHERE r.user_id = ${userId} ${tail}`;
}
