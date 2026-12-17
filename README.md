<div align="center">
  <img src="docs/logo.svg" alt="Llip Logo" width="120" />

  # Llip

  **Self-hosted map of places to visit, eat and drink, shared with friends: 5-star ratings and comments, with Authentik single sign-on.**

  [![Status](https://img.shields.io/badge/status-work%20in%20progress-orange)](#--disclaimer)
  [![License](https://img.shields.io/badge/license-AGPL%203.0-blue)](LICENSE)
  [![React](https://img.shields.io/badge/React-19-61DAFB)](https://react.dev)
  [![MapLibre](https://img.shields.io/badge/MapLibre%20GL-5-396CB2)](https://maplibre.org)
  [![Node.js](https://img.shields.io/badge/Node.js-24-339933)](https://nodejs.org)
  [![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1)](https://www.postgresql.org)
  [![Web](https://img.shields.io/badge/web-llip.bayfield.dev-brightgreen)](https://llip.bayfield.dev)

  <br />
  <br />

  <img src="docs/screenshots/map-light.png" alt="The map in the light theme" width="900" />
</div>


## ⚠️ • Disclaimer

This is a personal project built for my own use, not a polished product: expect missing pieces, sharp edges, and breaking changes.


## 📋 • Table of Contents

- [📖 • Overview](#--overview)
- [📸 • Screenshots](#--screenshots)
- [🧩 • Components](#--components)
- [🛠️ • Tech Stack](#️--tech-stack)
- [🚀 • Getting Started](#--getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Environment Variables](#environment-variables)
  - [Running Locally](#running-locally)
- [🔐 • Sign-in & Security](#--sign-in--security)
- [🤖 • Assistant (MCP)](#--assistant-mcp)
- [⌨️ • Keyboard Shortcuts](#️--keyboard-shortcuts)
- [🗺️ • Map Data](#️--map-data)
- [❤️ • Health Check](#️--health-check)
- [📁 • Project Structure](#--project-structure)
- [🐳 • Docker Deployment](#--docker-deployment)
- [🙌 • Credits](#--credits)
- [📄 • License](#--license)


## 📖 • Overview

Llip is a shared map for a group of friends: everyone adds the cafés, restaurants, bars, sights and walks they liked, rates them out of 5 and leaves a comment. Everyone who can sign in sees every place, so the group is simply whoever your identity provider lets in. The UI is built like my other apps ([Calendar](https://github.com/PaulBayfield/calendar.bayfield.dev), [Notes](https://github.com/PaulBayfield/notes.bayfield.dev), [DevTime](https://github.com/PaulBayfield/dev.bayfield.dev)): same header, sidebar, side panel, settings and update check.

Key features:
- **The map:** a MapLibre globe (as on [maps.bayfield.dev](https://maps.bayfield.dev)) with CARTO base maps that follow the theme, and a satellite view ([EOX Sentinel-2 cloudless](https://s2maps.eu), no API key) from the layers button. Places are coloured by category and grouped when zoomed out. On opening, the map centres on the area with the most places
- **Places:** name, category (restaurant, bakery, café, bar, sight, monument, museum, cinema, activity, nature, shop, stay, other), address, link and, for restaurants, cafés, bars and stays, a price level from € to €€€€ (as on Google Maps). Add one with the address search, a click or a right-click on the map; drag the pin to adjust. Their author (or an admin) can edit or delete them. Two places can't share a spot (within 10 m). A place can be marked **private**: only open on heritage days (Journées du patrimoine), private visits or events, which its page says with a padlock
- **Place details in a popup or the side panel**, as Calendar's events: a frosted-glass popup beside the place on the map that follows it as the map moves (a bottom sheet on phones), or the side panel. Switch from the buttons in their header or in **Settings → Preferences**
- **Ratings and comments:** one review per person and place, 0.5 to 5 stars in half stars (4.5) with an optional comment. Places show the average and everyone's reviews
- **To-do list** (`/saved`): save the places you want to try ("Not been yet" when adding one, or Save on a place). They're grouped by category; rating one moves it to Done. "Everyone" shows what the whole group wants to try, and who
- **Planned visits** (`/plans`), as in Cooking: "Plan" on a place puts it on a day, with an optional time and a note. They show up in Google Calendar (Apple Calendar, Outlook): subscribe it to your private `.ics` address from **Settings → Data** (`/api/public/calendar/<token>.ics`, renewable or off), or download an `.ics` file. Plans are private; add guests by email, and whoever signs in to Llip with that email sees the plan too, read-only, in the app and in their own calendar. Llip sends no email, and neither does Google for a calendar followed by address
- **Lists and filters:** all places, the ones you added, the ones you haven't rated yet, the top rated (4 stars and up), and per category. The side panel lists the places in view (or everywhere), sorted by date, rating, name or distance, and filtered by price
- **Live:** whatever a friend adds, edits, deletes or rates shows up at once on every open screen, with a notice when someone adds or rates a place (Server-Sent Events over PostgreSQL `LISTEN/NOTIFY`)
- **Public transport:** the bus, tram and metro lines and stops of the networks an admin picks (**Settings → Public transport**, Reims to start with), from the official timetables published on [transport.data.gouv.fr](https://transport.data.gouv.fr) (GTFS). Turn the layer on from the layers button; click a line to see its stops in each direction, drawn on the map, or a stop to see its lines and next departures (published timetables, not live). A place's details list the stops within 500 m. Networks are imported in the background and checked every night
- **Shareable links:** `/p/<id>` opens a place
- **Public page** (`/public`, off by default): a read-only map anyone can open without signing in, with each place's ratings but no comments and no names. It's laid out like the app: a sidebar with all places, the top rated, private places and the categories; the side panel's list (in view or everywhere, sorted, filtered by price); and a search (`Ctrl+K`) over the places and categories only, never addresses. A welcome panel explains the map, private places and what stays private. An admin turns it on in **Settings → Public page**
- **Search** (`Ctrl+K`): places, categories, addresses (and add the result as a new place), settings
- **Sign in with Authentik** (OIDC) only: no Llip passwords; MFA is Authentik's job. See and sign out your devices
- **Themes:** System, Light, Dark, Rosé Pine, Rosé Pine Dawn. UI in English or French
- **Profile stats** (Settings → Profile): visits, average rating compared to your friends, to-do and done, places added, usual price, visits per month, the categories you go to, how you rate, the words that come back in your comments and your favourites
- **Assistant (MCP):** connect Claude (or any MCP client) to Llip with a personal token. It reads your taste profile and everyone else's, searches places, recommends ones you haven't been to and manages your to-do list and planned visits, following your **custom instructions** (Settings → Assistant)
- Export every place and review as GeoJSON


## 📸 • Screenshots

| | |
|---|---|
| <img src="docs/screenshots/place-light.png" alt="A place with its reviews" /> | <img src="docs/screenshots/globe-dark.png" alt="Every place on the globe, dark theme" /> |
| A place with everyone's reviews | Every place, dark theme |
| <img src="docs/screenshots/add-place-light.png" alt="Adding a place" /> | <img src="docs/screenshots/settings-light.png" alt="Settings" /> |
| Adding a place, with a first rating | Settings, the same as the other apps |


## 🧩 • Components

```mermaid
flowchart TD
    You(("You and your friends"))
    Web["Web app (Vite + React + MapLibre)"]
    Server["Server (Node + Hono)<br/>static host · app API"]
    DB[("PostgreSQL<br/>places · reviews · users")]
    Auth[("Authentik<br/>OIDC")]
    Tiles[("CARTO · EOX<br/>map and satellite tiles")]
    Google[("Google Places<br/>address search")]
    GeoPol[("GeoPol<br/>OpenStreetMap search")]

    You -- "uses" --> Web
    Web -- "served by, calls" --> Server
    Web -- "map tiles" --> Tiles
    Server -- "stores" --> DB
    Server -- "sign-in" --> Auth
    Server -- "geocoding" --> Google
    Server -. "if Google is unset or fails" .-> GeoPol
```

| Component | Description |
|---|---|
| [`src`](src) | The React app: the map, the places panel, search, settings. |
| [`server`](server) | A Hono server on Node: the app's API, sign-in, address search (Google Places, falling back to GeoPol), the GitHub release check, and the web build. |


## 🛠️ • Tech Stack

| Layer | Technology |
|---|---|
| Frontend | [React 19](https://react.dev), TypeScript, [Vite](https://vite.dev), [MapLibre GL JS](https://maplibre.org) |
| Map | [CARTO](https://carto.com/basemaps) Positron / Dark Matter styles, OpenStreetMap data |
| Geocoding | [Google Places API (New)](https://developers.google.com/maps/documentation/places/web-service) falling back to [GeoPol](https://github.com/PaulBayfield/geo.bayfield.dev) (OpenStreetMap data, Photon-compatible); called by the server |
| Server | Node.js ≥ 24 (runs TypeScript directly), [Hono](https://hono.dev) |
| Database | PostgreSQL via [postgres.js](https://github.com/porsager/postgres); [embedded-postgres](https://github.com/leinelissen/embedded-postgres) for local development |
| Auth | OIDC (authorization code + PKCE) with Authentik |
| Containerization | Docker Compose, images on `ghcr.io` |


## 🚀 • Getting Started

### Prerequisites

- [Node.js](https://nodejs.org) ≥ 24 and npm
- *(Deployment)* Docker & Docker Compose, and a reverse proxy
- *(Optional)* An [Authentik](https://goauthentik.io) instance (or any OIDC provider)

### Installation

```sh
# 1. Clone the repository
git clone https://github.com/PaulBayfield/llip.bayfield.dev.git
cd llip.bayfield.dev

# 2. Install the app's and the server's dependencies
npm install && npm --prefix server install

# 3. Copy the server's env file, then fill it in
cp server/.env.example server/.env
```

### Environment Variables

[`server/.env.example`](server/.env.example) → `server/.env`, read by the server (locally or in Docker):

| Variable | Required | Description |
|---|---|---|
| `PUBLIC_URL` | **Yes** | Where Llip is reachable (OIDC redirect) |
| `DATABASE_URL` | **Yes** | PostgreSQL connection URL (Docker Compose sets it) |
| `DATABASE_POOL_MAX` | No (default `10`) | Database connections |
| `PORT` | No (default `8800`) | Port to listen on |
| `OIDC_ISSUER` | **Yes** | Authentik's issuer URL, e.g. `https://auth.example.com/application/o/llip/` |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | **Yes** | The provider's client credentials |
| `OIDC_NAME` | No (default `Authentik`) | Shown on the sign-in button |
| `OIDC_AUTO_CREATE` | No (default `true`) | Create an account on first SSO sign-in; `false` only lets in users an admin created |
| `OIDC_ALLOWED_GROUPS` | No | Comma-separated groups (`groups` claim) allowed in: your group of friends |
| `OIDC_ADMIN_GROUPS` | No | Comma-separated groups whose members are admins (e.g. `projects_llip_admin`). Checked at every sign-in: joining makes you an admin, leaving makes you a collaborator, and admin rights can't be changed in **Moderation → Users** |
| `OIDC_DEFAULT_ROLE` | No (default `collaborator`) | Role of accounts created on first sign-in: `collaborator` or `viewer` (read-only). Admins change roles in **Moderation → Users** |
| `DEV_LOGIN_USER` | No | Local development only: a "Development sign-in" button that signs in as this user without Authentik. Ignored unless `PUBLIC_URL` is `http://localhost` |
| `SESSION_IDLE_DAYS` | No (default `30`) | Idle days before a session expires |
| `CLIENT_IP_HEADER` | No | Header with the visitor IP from your proxy, for rate limiting (e.g. `cf-connecting-ip`) |
| `GOOGLE_MAPS_API_KEY` | No | Address search with Google Maps, as in Calendar: enable **Places API (New)** on the key. Without it, or when Google fails, GeoPol answers |
| `GEOCODER_URL` | No (default `https://geo.bayfield.dev`) | The [GeoPol](https://github.com/PaulBayfield/geo.bayfield.dev) (or any Photon) instance used without a Google key or when Google fails; empty switches it off |
| `GEOCODER_API_KEY` | No | GeoPol API key, sent as `X-API-Key`, when the instance requires one |
| `UMAMI_WEBSITE_ID` / `UMAMI_SCRIPT_URL` | No | [Umami](https://umami.is) analytics: the website's id and your Umami's `/script.js`. Set both to add the tracker to every page; it counts page views, including moves between pages in the app |
| `UMAMI_HOST_URL` | No | Where the tracker sends its data, when not where the script comes from |
| `UMAMI_DOMAINS` | No | Only track on these comma-separated hostnames (e.g. `llip.bayfield.dev`) |
| `UMAMI_TRACK_MCP` | No (default `true`) | With Umami on, also count the MCP servers' connections and tool calls from the server (`mcp: search_places`, `public mcp: connect`…): the tool, whether it worked and the client, never the arguments or who called. `false`: pages only |
| `UPDATE_CHECK` | No (default `true`) | Look on GitHub for a newer release, shown in **Settings → About**. `false` stops the outbound request |

[`.env.example`](.env.example) → `.env` holds `POSTGRES_PASSWORD` for Docker Compose.

### Running Locally

```sh
npm --prefix server run db:dev   # a local Postgres on :5437 (embedded-postgres), data in server/data
npm --prefix server run seed     # optional: a "demo" admin, three friends, a viewer, 24 places and their reviews
npm run server                   # API on :8800, needs server/.env
npm run dev                      # web UI on http://localhost:1440 (proxies /api to :8800)
```

Set `OIDC_*` to sign in with Authentik (add `http://localhost:1440/api/auth/oidc/callback` as a redirect URI, with `PUBLIC_URL=http://localhost:1440`), or `DEV_LOGIN_USER=demo` for a local-only development sign-in. The first account ever created is the admin.


## 🔐 • Sign-in & Security

- **Authentik only:** there are no Llip passwords. Authorization code flow with PKCE, state and nonce; the server is a confidential client and checks the ID token's issuer, audience and nonce. Access and admin rights can follow Authentik groups (`OIDC_ALLOWED_GROUPS`, `OIDC_ADMIN_GROUPS`), read from the `groups` claim at each sign-in. Turn on MFA in Authentik.
- **Accounts:** created on first sign-in (unless `OIDC_AUTO_CREATE=false`). Accounts created by an admin are claimed by the first sign-in with the same email or username.
- **Roles:** **viewers** see every place and review and keep their own to-do list, but can't add, edit or review places. **Collaborators** add places, edit their own and review any. **Admins** can also edit any place and manage users. Only admins change roles, in **Moderation → Users**, and nobody can change their own. With `OIDC_ADMIN_GROUPS`, admin rights come from the groups instead.
- **Who sees what:** every signed-in person sees every place and review. Only a place's author, or an admin, can edit or delete it; collaborators manage their own review. When someone deletes their account, their reviews go with it but the places they added stay.
- **Planned visits** are seen only by their organiser and guests, not by admins in the app. Guests don't see each other's emails. The calendar address is a secret: whoever has it reads that person's plans, until they renew it or turn it off.
- **Moderation:** admins get a **Moderation** page (`/admin`) with everyone's latest reviews and places (search, filter by person), the accounts, and an **activity log**. They can remove a review or only its comment, remove a place, and suspend an account (signed out everywhere, refused at sign-in and by the assistant; their places and reviews stay). Each removal asks for an optional reason, and the log keeps a copy of what was removed. The log records every admin action (roles, private profiles, suspensions, deleted accounts, edits to someone else's place, the public page switches) and every deleted place, and is never edited.
- **Sessions:** random tokens in an `HttpOnly`, `SameSite=Lax` cookie (`__Host-` prefixed over HTTPS); only their hashes are stored. See and revoke devices in **Settings → Security**; admins can sign a user out everywhere.
- Cookie-authenticated writes must come from Llip's own origin; a strict Content-Security-Policy (its own origin, plus CARTO for the map); rate limits on adding places and on the address search.


## 🤖 • Assistant (MCP)

Llip is a [Model Context Protocol](https://modelcontextprotocol.io) server at `/api/mcp` (Streamable HTTP, stateless, JSON responses). In **Settings → Assistant**, create a token (one per client), then:

```sh
claude mcp add --transport http llip https://llip.bayfield.dev/api/mcp --header "Authorization: Bearer llip_…"
```

Other clients take the same URL and header in their MCP settings. A token acts as you; only its hash is stored, and deleting it cuts the client off at once.

| Tool | What it does |
|---|---|
| `get_profile` | Someone's taste profile (yours by default): stats, favourite and least liked places, categories, price levels, how they rate compared to their friends, the words in their comments, their to-do list. Yours includes your custom instructions |
| `list_friends` | Everyone on the server, with their places, visits and to-do counts |
| `search_places` | By name, address or comment, category, rating, price, distance, visited or not |
| `get_place` | One place with everyone's reviews |
| `get_todo_list` | Someone's to-do list, and what they've done since |
| `recommend_places` | Places you haven't been to, ranked from your taste, your friends' ratings and the to-do lists, with the reasons |
| `list_plans` | Your planned visits, and those you're a guest of |
| `add_to_todo_list` / `remove_from_todo_list` | Your to-do list |
| `plan_visit` / `cancel_plan` | Your planned visits (with the to-do list, the only writes) |

Your **custom instructions** (diet, budget, language…) are sent as the server's instructions when a client connects, and as the `llip://instructions` resource; your profile is also the `llip://profile/me` resource.

### Public assistant

With the public page on, an admin can also turn on the **public assistant** (Settings → Public page): an MCP server anyone can connect to without a token, at `/api/public/mcp`. It's read-only and sees exactly what the public page shows (places, their anonymous ratings, private places), never names or comments; its search doesn't look into comments either.

```sh
claude mcp add --transport http llip-public https://llip.bayfield.dev/api/public/mcp
```

| Tool | What it does |
|---|---|
| `search_places` | By name or address, category, average rating, price, distance; private places can be left out |
| `get_place` | One place with all its ratings (anonymous, highest first) |
| `map_overview` | How many places and ratings, the average, private places, and each category |


## ⌨️ • Keyboard Shortcuts

The same keys as Calendar, Notes and DevTime.

| Key | Action |
|---|---|
| `Ctrl+K` or `/` | Search places, categories, addresses, settings |
| `N` | Add a place |
| `S` | Save the open place to your to-do list (or take it off) |
| `F` | Show all places (with the current filters) |
| `Ctrl+B` (or `\`) · `.` | Toggle sidebar · side panel |
| `Ctrl+,` | Settings |
| `Esc` | Close / cancel |

Right-click (or long-press) the map to add a place there.


## 🗺️ • Map Data

- **Base maps:** CARTO's [Positron and Dark Matter](https://github.com/CartoDB/basemap-styles) vector styles, loaded straight from CARTO by the browser. Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, © [CARTO](https://carto.com/attributions).
- **Address search, as in Calendar:** Google Places when `GOOGLE_MAPS_API_KEY` is set, otherwise [GeoPol](https://github.com/PaulBayfield/geo.bayfield.dev) (OpenStreetMap, through its Photon-compatible API). If Google fails (quota, billing, a key not allowed for these APIs), GeoPol answers instead. The server makes the calls (`/api/app/geocode`, `/api/app/place`, `/api/app/reverse`), so the key never reaches the browser, and results are biased towards the map centre.
  - Picking a Google suggestion fills in its position, address, website, price level and category. Each search is one Google autocomplete session (one billable session until a place is picked).
  - Clicking the map fills the address with GeoPol (Google's Geocoding API only without `GEOCODER_URL`: it refuses keys restricted to websites).
  - The key can be a server key (restricted to those two APIs and your server's IP), or a website key that allows `https://llip.bayfield.dev/*`: the server sends that address as the referer.
  - Point `GEOCODER_URL` at your own GeoPol or Photon instance if you'd rather not use geo.bayfield.dev.


### Public transport data

- **Source:** the public transport datasets of [transport.data.gouv.fr](https://transport.data.gouv.fr) with a GTFS feed (every French transport authority must publish there, under the Licence Ouverte / ODbL depending on the network). The server downloads the catalogue (cached a day) and the feeds of the networks an admin added, never the browser.
- **Storage:** timetables are kept compactly: a trip is a start time on a shared timing profile of a route's stop pattern, so Reims (452,000 stop times) takes about 4 MB and Lyon about 60 MB. Unchanged feeds (same `ETag`) aren't downloaded again.
- **Import:** one network at a time, streamed from the ZIP. A large network needs memory while it imports (about 500 MB for Lyon): the Île-de-France feed (230 MB) needs a bigger server.

## ❤️ • Health Check

```sh
curl http://localhost:8800/api/health
```

```json
{ "ok": true }
```

It also checks the database connection. The Docker image uses it as its `HEALTHCHECK`.


## 📁 • Project Structure

```
llip.bayfield.dev/
├── .github/workflows/
│   ├── ci.yml                  # Type-checks and builds the web app and server
│   └── deployment.yaml         # Builds & publishes the Docker image to ghcr.io, creates the release
├── src/                        # React app
│   ├── components/             # MapView, PlacePanel, Stars, Sidebar, Toolbar, search, settings, ...
│   ├── lib/                    # API client, i18n, settings, router, app context
│   ├── styles.css              # Shared with Calendar, Notes and DevTime
│   ├── places.css              # The map, categories, stars and the place panel
│   └── App.tsx
├── server/
│   ├── src/
│   │   ├── index.ts            # Routes, security headers, static hosting
│   │   ├── auth.ts             # Sessions and Authentik (OIDC) sign-in
│   │   ├── api.ts              # Places, reviews, address search, profile, admin
│   │   ├── profile.ts          # Profiles: stats and taste from reviews, comments, to-do lists
│   │   ├── plans.ts            # Planned visits and their guests
│   │   ├── ics.ts              # The calendar file (iCalendar)
│   │   ├── mcp.ts              # The MCP server for assistants
│   │   ├── updates.ts          # GitHub release check
│   │   └── db.ts               # Schema migrations
│   └── scripts/                # Dev database and demo data
├── Dockerfile
└── docker-compose.yml
```


## 🐳 • Docker Deployment

One container serves the web app and the API; PostgreSQL runs next to it.

```sh
cp .env.example .env                  # POSTGRES_PASSWORD
cp server/.env.example server/.env    # PUBLIC_URL, OIDC_*…  (drop the local DATABASE_URL line)
docker compose up -d
```

Pushing to `main` builds and publishes the image to `ghcr.io/paulbayfield/llip.bayfield.dev` (tagged `latest` and the `package.json` version) and creates a GitHub release for a new version, via [`deployment.yaml`](.github/workflows/deployment.yaml). Put it behind your reverse proxy at `https://llip.bayfield.dev` → `localhost:8800`.


## 🙌 • Credits

| Person | Role |
|---|---|
| [Paul Bayfield](https://github.com/PaulBayfield) | Creator & maintainer |

Llip also relies on:

| Project | Used for |
|---|---|
| [MapLibre GL JS](https://maplibre.org) | The map and the globe |
| [CARTO](https://carto.com/basemaps) & [OpenStreetMap](https://www.openstreetmap.org) | Base maps and map data |
| [Google Maps Platform](https://developers.google.com/maps) | Address search and place details |
| [GeoPol](https://github.com/PaulBayfield/geo.bayfield.dev) | Address search without Google, and map clicks |
| [Lucide](https://lucide.dev) | Icons |
| [Rosé Pine](https://rosepinetheme.com) | The Rosé Pine and Rosé Pine Dawn themes |


## 📄 • License

Llip is licensed under the [AGPL 3.0](LICENSE).

```
Llip
Copyright (C) 2026 Paul Bayfield

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
```
