# 100K Club

A mobile-first web app where you and your friends track progress to **100,000 push-ups each by 31 December 2027**.

- **Fast logging.** Open the app, pick an amount and tap **Log**. It remembers your usual set size. You can also log for yesterday or any earlier day.
- **Easy corrections.** Tap any set to change the number or the day, or to delete it. Logging, editing and deleting all have an **Undo** button.
- **Progress at a glance.** See today's target, your total, how far ahead of or behind pace you are, your streak, and a forecast finish date.
- **Milestones.** When anyone passes 10,000, 50,000 or 100,000, they get a full-screen celebration. Everyone else sees it the next time they open the app, or straight away if it's open. When the whole crew has passed a milestone, there's a crew celebration too. Milestones aren't shown in the app until someone reaches them.
- **Achievements.** Four ladders (best day, streak, on-pace days, sets in a day). A short notice appears when you unlock one.
- **Crew.** Leaderboard for today, this week, this month and all time. Each person shows as logged today, not yet, missed yesterday, or absent for N days. A **Gone quiet** notice lists anyone absent two or more days, with a **Nudge** button that shares a message to your group chat.
- **History.** Activity heatmap and a day-by-day list. Tap any day to add, fix or delete sets.
- **Installable and works offline.** Sets logged without signal are saved on the phone and sync when you're back online.

No build step: it's plain HTML, CSS and JavaScript. Hosting is free on GitHub Pages and the database is free on Supabase.

---

## 1. Try it locally

```bash
python serve.py
# open http://localhost:8642/?demo   (loads a fake crew to try out)
```

Use `serve.py` rather than `python -m http.server`:

- It turns off caching. With `http.server`, Chrome can keep showing old CSS and JavaScript after you change the code.
- It runs on port 8642, so it won't clash with other local tools that expect port 8000.
- It doesn't log a 404 each time Chrome DevTools checks for `/.well-known/appspecific/com.chrome.devtools.json`.

If the page still looks out of date, hard-refresh with **Ctrl+Shift+R**.

Without Supabase configured, the app runs in **demo mode** and keeps data in that browser only.

## 2. Set up the shared database (free, about 5 minutes)

1. Create a free account at [supabase.com](https://supabase.com) and click **New project**.
2. Open **SQL Editor**, paste in [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
3. In **Project Settings → API** (or **Connect**), copy the **Project URL** and the **anon / publishable key**.
4. Paste both into [`js/config.js`](js/config.js):

   ```js
   SUPABASE_URL: 'https://xxxx.supabase.co',
   SUPABASE_ANON_KEY: 'eyJ…', // or sb_publishable_…
   ```

The anon key is designed to be public. The row-level security rules in `schema.sql` control what it can do.

Free Supabase projects pause after about a week with no activity. Daily logging keeps yours awake.

## 3. Host it on GitHub Pages (free)

1. Create an empty repository on GitHub, for example `pushups`.
2. Push this folder:

   ```bash
   git remote add origin https://github.com/<your-username>/pushups.git
   git push -u origin main
   ```

3. On GitHub, open **Settings → Pages**. Set the source to **Deploy from a branch**, choose `main` and `/ (root)`, then click **Save**.
4. About a minute later the app is live at `https://<your-username>.github.io/pushups/`. Share that link with your friends.

## 4. Install it on your phone

- **iPhone (Safari):** tap Share, then **Add to Home Screen**.
- **Android (Chrome):** open the menu and tap **Add to Home screen** or **Install app**.

The first time each person opens the app, they create a player with a name and a colour. After that the phone remembers them.

---

## Configuration

Edit [`js/config.js`](js/config.js):

| Setting | Default | Meaning |
| --- | --- | --- |
| `GOAL` | `100000` | Push-ups per person |
| `START` | `2027-01-01` | Pace is measured from this date. Push-ups logged earlier still count. |
| `END` | `2027-12-31` | Deadline |
| `MILESTONES` | `10000, 50000, 100000` | Totals that trigger a celebration |

## Good to know

- **There's no login.** Anyone with the link can log, and the app only lets you edit your own sets. That's fine for a group of friends, but don't post the link publicly.
- **Celebrations** are tracked on each device. A milestone reached in the last 30 days shows once on every phone. Someone who joins later won't see a backlog of old ones.
- **Removing a player:** delete their row from the `players` table in Supabase's Table Editor. Their sets are deleted with it.
- **Backups:** use **Profile → Export my sets (CSV)**, or export the tables from Supabase.
- **Days** follow each phone's local date, so a set logged at 11:58pm counts for that day.

## Project layout

```
index.html            app shell and tab bar
css/styles.css        styling
js/app.js             screens, logging and editing, celebrations, routing
js/stats.js           totals, streaks, pace, milestones, achievements
js/store.js           Supabase and local-storage data, offline queue
js/dates.js           date helpers
js/fx.js              confetti, the "+25" animation, haptics
js/config.js          your settings
sw.js                 offline caching
serve.py              local dev server
supabase/schema.sql   database tables and access rules
```
