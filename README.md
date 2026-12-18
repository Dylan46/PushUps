# 💪 100K Club

A mobile-first web app where you and your crew track the race to **100,000 push-ups each by 31 Dec 2027**.

- **Two-tap logging.** Open the app, tap an amount, tap **Log**. It remembers your usual set size. You can also log to Yesterday or any past day you forgot.
- **Fix mistakes easily.** Tap any set to change the number or the day, or to delete it. Every change has **Undo**.
- **See where you stand.** A daily target ring shows what you need today, and the app tracks your total, ahead/behind pace, a finish forecast, and your streak.
- **Game layer.** 20 levels (Rookie → Final Boss → 100K Legend), 21 badges, confetti, XP bar.
- **Crew.** Live leaderboard for Today, Week, Month and All-time, with status for each person (🎯 target hit · ⏳ not yet · 😴 missed yesterday · 👻 AWOL), a slacker alert, and a **Nudge** button that shares a message to your group chat.
- **History.** Activity heatmap plus a day-by-day list. Tap any day to add, fix or delete sets.
- **Installable and works offline.** Add it to your home screen. Sets logged without signal are saved on the phone and sync when you're back online.

No build step: it's plain HTML, CSS and JS modules. Hosting is free on GitHub Pages and the database is free on Supabase.

---

## 1. Try it locally

```bash
python -m http.server 8000
# open http://localhost:8000/?demo   ← loads a fake crew to play with
```

Without Supabase configured, the app runs in **solo demo mode** and saves data in that browser only.

## 2. Set up the shared database (free, ~5 min)

1. Create a free account at [supabase.com](https://supabase.com) and click **New project**.
2. Open **SQL Editor**, paste the contents of [`supabase/schema.sql`](supabase/schema.sql), and click **Run**.
3. In **Project Settings → API** (or **Connect**), copy the **Project URL** and the **anon / publishable key**.
4. Paste both into [`js/config.js`](js/config.js):

   ```js
   SUPABASE_URL: 'https://xxxx.supabase.co',
   SUPABASE_ANON_KEY: 'eyJ…' // or sb_publishable_…
   ```

The anon key is meant to be public. Access is controlled by the row-level security rules in `schema.sql`.

> **Note:** free Supabase projects pause after about a week with no activity. If you're logging daily, this won't happen.

## 3. Host it on GitHub Pages (free)

1. Create an empty repo on GitHub, e.g. `pushups` (don't add a README).
2. Push this folder:

   ```bash
   git remote add origin https://github.com/<your-username>/pushups.git
   git push -u origin main
   ```

3. On GitHub, go to **Settings → Pages → Build and deployment**, set **Source** to *Deploy from a branch*, choose **Branch: `main` / root**, and click **Save**.
4. After about a minute the app is live at `https://<your-username>.github.io/pushups/`. Send that link to the crew.

## 4. Everyone: install it

- **iPhone (Safari):** Share → **Add to Home Screen**
- **Android (Chrome):** ⋮ menu → **Add to Home screen** / **Install app**

The first time each person opens it, they create a player (name, emoji, colour). After that, the phone remembers who they are.

---

## Configuration

Edit [`js/config.js`](js/config.js):

| Setting | Default | Meaning |
| --- | --- | --- |
| `GOAL` | `100000` | Push-ups per person |
| `START` | `2027-01-01` | Pace tracking starts here. Reps logged earlier still count and put you ahead. |
| `END` | `2027-12-31` | Deadline |

## Good to know

- **There's no login.** Anyone with the link can log, and the app trusts each person to only edit their own sets (the UI only lets you edit yours). That's fine for a group of mates. If you ever need to fix something by hand, use the Supabase **Table Editor**.
- **Removing a player:** delete their row in the Supabase Table Editor (`players`). Their sets are deleted with it.
- **Backups:** **Me → Export my sets (CSV)**, or export the tables from Supabase.
- **Days** use each phone's local date, so a set logged at 11:58pm counts for that day.

## Project layout

```
index.html            app shell + tab bar
css/styles.css        all styling
js/app.js             views, logging/editing, routing
js/stats.js           totals, streaks, pace, levels, badges
js/store.js           Supabase + local storage backends, offline outbox
js/dates.js           local-date helpers
js/fx.js              confetti, floating +XP, haptics
js/config.js          ← your settings
sw.js                 offline caching
supabase/schema.sql   database tables and policies
```
