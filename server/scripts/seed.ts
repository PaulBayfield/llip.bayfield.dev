// Fills a development database with a group of friends, their places and reviews.
//   npm run seed    → user "demo" (set DEV_LOGIN_USER=demo to sign in as it locally), three friends and a viewer (sam).
// Running it again replaces the demo data.

import { migrate, sql } from "../src/db.ts";

const USERS = [
  { id: "demo", name: "Demo", role: "admin" },
  { id: "camille", name: "Camille", role: "collaborator" },
  { id: "hugo", name: "Hugo", role: "collaborator" },
  { id: "lea", name: "Léa", role: "collaborator" },
  { id: "sam", name: "Sam", role: "viewer" },
];

type Seed = { name: string; category: string; lat: number; lng: number; address: string; url?: string; price?: number; by: string; days: number; reviews: [user: string, rating: number, comment: string][] };

const PLACES: Seed[] = [
  // Paris
  { name: "Du Pain et des Idées", price: 1, category: "cafe", lat: 48.8718, lng: 2.3632, address: "34 Rue Yves Toudic, 75010 Paris", by: "demo", days: 40, reviews: [["demo", 5, "The pistachio escargot is worth the queue."], ["camille", 5, "Best bakery in Paris, go early."], ["hugo", 4, ""]] },
  { name: "Le Comptoir du Relais", price: 3, category: "restaurant", lat: 48.8521, lng: 2.3387, address: "9 Carrefour de l'Odéon, 75006 Paris", by: "camille", days: 35, reviews: [["camille", 4, "Classic bistro, book for dinner."], ["lea", 4, "Great terrace at lunch."]] },
  { name: "Musée de l'Orangerie", category: "museum", lat: 48.8638, lng: 2.3226, address: "Jardin des Tuileries, 75001 Paris", url: "https://www.musee-orangerie.fr", by: "lea", days: 33, reviews: [["lea", 5, "The Water Lilies rooms, on a weekday morning."], ["demo", 5, ""]] },
  { name: "Le Syndicat", price: 2, category: "bar", lat: 48.8707, lng: 2.3536, address: "51 Rue du Faubourg Saint-Denis, 75010 Paris", by: "hugo", days: 30, reviews: [["hugo", 5, "French-only spirits, inventive cocktails."], ["demo", 4, "Loud on Fridays, perfect."]] },
  { name: "Parc des Buttes-Chaumont", category: "nature", lat: 48.8809, lng: 2.3828, address: "1 Rue Botzaris, 75019 Paris", by: "demo", days: 28, reviews: [["demo", 5, "Picnic up by the temple at sunset."], ["camille", 4, ""], ["lea", 5, "Rosa Bonheur for a drink after."]] },
  { name: "Sacré-Cœur", category: "sight", lat: 48.8867, lng: 2.3431, address: "35 Rue du Chevalier de la Barre, 75018 Paris", by: "lea", days: 27, reviews: [["lea", 4, "Climb the dome for the view."], ["hugo", 3, "Crowded, go at 8am."]] },
  { name: "Shakespeare and Company", category: "shop", lat: 48.8526, lng: 2.3471, address: "37 Rue de la Bûcherie, 75005 Paris", by: "camille", days: 25, reviews: [["camille", 5, "Upstairs reading room!"], ["demo", 4, ""]] },
  { name: "Breizh Café", price: 2, category: "restaurant", lat: 48.8608, lng: 2.3626, address: "109 Rue Vieille du Temple, 75003 Paris", by: "hugo", days: 22, reviews: [["hugo", 5, "Buckwheat galette + raw cider."], ["lea", 4, "Book ahead."], ["camille", 5, ""]] },
  { name: "Ten Belles", price: 1, category: "cafe", lat: 48.8722, lng: 2.3637, address: "10 Rue de la Grange aux Belles, 75010 Paris", by: "camille", days: 20, reviews: [["camille", 4, "Flat white by the canal."]] },
  { name: "Le Mary Celeste", price: 2, category: "bar", lat: 48.8622, lng: 2.3647, address: "1 Rue Commines, 75003 Paris", by: "demo", days: 18, reviews: [["demo", 4, "Oysters at happy hour."], ["hugo", 4, ""]] },
  { name: "Musée Rodin", category: "museum", lat: 48.8553, lng: 2.3159, address: "77 Rue de Varenne, 75007 Paris", by: "lea", days: 16, reviews: [["lea", 5, "The garden alone is worth it."]] },
  { name: "Pink Mamma", price: 2, category: "restaurant", lat: 48.8805, lng: 2.3357, address: "20bis Rue de Douai, 75009 Paris", by: "hugo", days: 14, reviews: [["hugo", 3, "Fun place, long wait."], ["camille", 4, "Get the truffle pasta."]] },
  { name: "Canal Saint-Martin", category: "sight", lat: 48.8717, lng: 2.3659, address: "Quai de Valmy, 75010 Paris", by: "demo", days: 12, reviews: [] },
  { name: "Hôtel Amour", price: 3, category: "hotel", lat: 48.8786, lng: 2.3393, address: "8 Rue de Navarin, 75009 Paris", by: "camille", days: 10, reviews: [["camille", 4, "Lovely garden for brunch, even if you don't stay."]] },
  { name: "Marché des Enfants Rouges", price: 1, category: "restaurant", lat: 48.8628, lng: 2.3618, address: "39 Rue de Bretagne, 75003 Paris", by: "lea", days: 6, reviews: [["lea", 5, "Moroccan stand at the back."], ["demo", 4, ""]] },
  { name: "Coutume Café", price: 1, category: "cafe", lat: 48.8509, lng: 2.3176, address: "47 Rue de Babylone, 75007 Paris", by: "hugo", days: 3, reviews: [] },
  // Elsewhere
  { name: "Les Halles de Lyon Paul Bocuse", price: 3, category: "restaurant", lat: 45.7631, lng: 4.8507, address: "102 Cours Lafayette, 69003 Lyon", by: "camille", days: 60, reviews: [["camille", 5, "Saturday morning oysters and white wine."]] },
  { name: "Mont Saint-Michel", category: "sight", lat: 48.6361, lng: -1.5115, address: "50170 Le Mont-Saint-Michel", by: "lea", days: 90, reviews: [["lea", 5, "Stay for the evening tide."], ["hugo", 4, ""]] },
  { name: "Calanque d'En-Vau", category: "nature", lat: 43.2026, lng: 5.4999, address: "Parc national des Calanques, Cassis", by: "hugo", days: 80, reviews: [["hugo", 5, "Hike in from Port-Miou, bring water."]] },
  { name: "Borough Market", price: 2, category: "restaurant", lat: 51.5055, lng: -0.091, address: "8 Southwark St, London SE1 1TL", by: "demo", days: 100, reviews: [["demo", 4, "Go hungry, skip Saturdays."]] },
  { name: "Tate Modern", category: "museum", lat: 51.5076, lng: -0.0994, address: "Bankside, London SE1 9TG", by: "lea", days: 95, reviews: [["lea", 4, "Free, and the view from the 10th floor."]] },
  { name: "Antico Caffè Greco", price: 3, category: "cafe", lat: 41.9058, lng: 12.4815, address: "Via dei Condotti 86, 00187 Roma", by: "camille", days: 120, reviews: [["camille", 3, "Beautiful but pricey."]] },
  { name: "Fushimi Inari Taisha", category: "sight", lat: 34.9671, lng: 135.7727, address: "68 Fukakusa Yabunouchicho, Kyoto", by: "hugo", days: 200, reviews: [["hugo", 5, "Start at dawn and climb to the top."], ["demo", 5, ""]] },
  { name: "Katz's Delicatessen", price: 2, category: "restaurant", lat: 40.7223, lng: -73.9874, address: "205 E Houston St, New York", by: "demo", days: 150, reviews: [["demo", 4, "Pastrami on rye, tip the cutter."]] },
];

await migrate();
const ids = USERS.map((u) => u.id);
await sql`DELETE FROM places WHERE created_by IN ${sql(ids)}`;
await sql`DELETE FROM users WHERE id IN ${sql(ids)}`;
for (const u of USERS) await sql`INSERT INTO users (id, name, email, role) VALUES (${u.id}, ${u.name}, ${`${u.id}@example.com`}, ${u.role})`;

const DAY = 24 * 60 * 60_000;
for (const p of PLACES) {
  const at = new Date(Date.now() - p.days * DAY);
  const [{ id }] = await sql<{ id: string }[]>`
    INSERT INTO places (created_by, name, category, lat, lng, address, url, price, created_at, updated_at)
    VALUES (${p.by}, ${p.name}, ${p.category}, ${p.lat}, ${p.lng}, ${p.address}, ${p.url ?? ""}, ${p.price ?? null}, ${at}, ${at})
    RETURNING id::text`;
  for (const [i, [user, rating, comment]] of p.reviews.entries()) {
    const when = new Date(at.getTime() + (i + 1) * 0.3 * p.days * DAY * Math.random());
    await sql`INSERT INTO reviews (place_id, user_id, rating, comment, created_at, updated_at) VALUES (${id}, ${user}, ${rating}, ${comment}, ${when}, ${when})`;
  }
}

// Everyone's to-do list (a saved place someone already rated counts as done).
const SAVES: [user: string, place: string, daysAgo: number][] = [
  ["demo", "Canal Saint-Martin", 11],
  ["demo", "Coutume Café", 2],
  ["demo", "Hôtel Amour", 9],
  ["demo", "Mont Saint-Michel", 60],
  ["demo", "Calanque d'En-Vau", 45],
  ["demo", "Tate Modern", 30],
  ["demo", "Musée Rodin", 15],
  ["demo", "Du Pain et des Idées", 39],
  ["camille", "Coutume Café", 2],
  ["camille", "Fushimi Inari Taisha", 100],
  ["camille", "Musée Rodin", 14],
  ["hugo", "Musée Rodin", 12],
  ["hugo", "Mont Saint-Michel", 50],
  ["lea", "Le Syndicat", 20],
  ["lea", "Calanque d'En-Vau", 40],
];
for (const [user, name, days] of SAVES) {
  await sql`
    INSERT INTO saves (place_id, user_id, created_at)
    SELECT id, ${user}, ${new Date(Date.now() - days * DAY)} FROM places WHERE name = ${name}
    ON CONFLICT DO NOTHING`;
}

console.log(`Seeded ${USERS.length} users, ${PLACES.length} places and ${SAVES.length} saves. Sign in as "demo" (DEV_LOGIN_USER=demo).`);
await sql.end();
