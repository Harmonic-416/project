# Design: Separate Vocal and Guitar Apps

## Context

The shell was `App.jsx`. It kept one `activeTab` (home | guitar | vocal | social), rendered one tab at a time, and drew the bottom bar. Both instrument tabs were already self-contained: each has its own section bar, streak, help control and account chip, and each asks the shell to go somewhere through `onNavigate(name)`. The Guitar tab only ever calls `onNavigate('home')` (account chip, shared-attempt gate). That made it possible to split the app without editing the Guitar tab.

## Goals / Non-goals

**Goals:**
- two apps at their own addresses;
- no shared Home;
- every existing link and the sign-in round trip keep working;
- each page loads only its own instrument;
- each app installs as its own PWA;
- the Guitar code untouched.

**Non-goals:**
- two Vercel projects or domains;
- separate accounts;
- changing Supabase or OAuth configuration;
- redesigning either instrument's screens;
- new features.

## Decisions

### 1. Paths on one site, one HTML page per app (Vite multi-page)

`index.html`, `vocal.html` and `guitar.html` are three Rollup inputs. `entries/vocal.jsx` renders `<AppShell instrument="vocal" Main={VocalTab} />`, and `entries/guitar.jsx` does the same with `GuitarTab`. Because each entry imports only its own tab, the Vocal page never pulls alphaTab or the guitar models, and the Guitar page never pulls OSMD or the arranger (checked against the build manifest).

How the clean paths are served:
- **Vercel:** `/vocal` and `/guitar` are rewrites in `vercel.json`, ahead of the catch-all.
- **Vite dev and preview:** a small middleware does the same rewrite.

*Alternative rejected:* two Vercel projects (`harmonic-vocal`, `harmonic-guitar`). That needs a second CI deploy job and secrets, plus a second origin in Supabase's redirect allow-list and in the Google OAuth client. It also splits localStorage, so the onboarding record and files kept on the device would be duplicated. One site keeps all of that as it is.

*Alternative rejected:* one page that reads the path. It would bundle both instruments and could only offer one manifest, so it would not install as two apps.

### 2. The bare address only forwards (`shell/appRoute.js`)

`appPathFor(location, lastApp)`:
- goes to `/guitar` when the query says `instrument=guitar`;
- otherwise goes to the app this tab was last in (`sessionStorage['harmonic.app']`, which each app writes on load), or to Vocal;
- always keeps the query and hash.

That one rule covers:
- old share and rehearsal links;
- invite links;
- Supabase's `?code=` / `?error=` and implicit `#access_token=`;
- Google's `#id_token=`.

Sign-in keeps returning to the bare origin, so nothing in Supabase or Google changes. sessionStorage survives the provider round trip in the same tab, so you come back to the app you signed in from.

A link that reaches the wrong app (a guitar attempt opened at `/vocal`) is forwarded by `linkElsewhere` before anything renders.

### 3. The shell maps the tabs' existing navigation

`onNavigate(name)`:

| `name` | Goes to |
|---|---|
| this app's name | the tab |
| `'social'` | Friends |
| the other instrument | the other app's address |
| anything else (`'home'`) | the Account page |

The Account page is built from existing parts: `AuthPanel`, `AccountCard`, `SharedSection` and `useHomeData`. Friends is the unchanged `SocialTab`, given an `onBack`.

### 4. Service worker: one worker, two precached pages

The worker at `/` precaches both pages. Two settings make the clean paths work:
- `ignoreURLParametersMatching: [/.*/]`, so `/guitar?attempt=…` matches the precached `guitar.html`;
- `navigateFallbackDenylist` for `/vocal` and `/guitar`.

Without these, a query on an app's address fell through to the `index.html` fallback, which forwards back to the same address: a reload loop. It was found in the click-through and is covered by the build check.

Each app has a static manifest (`public/{vocal,guitar}.webmanifest`) with its own `id`, `start_url` and `scope`. VitePWA's generated manifest is turned off.

### 5. Usage analytics keep the `home` screen name

The Account page reports the `home` usage screen. Usage screens are a database allow-list (migration 0030), and adding a name would need a migration. The page took Home's place, so the old name keeps the numbers comparable.

## Risks / Trade-offs

- **Installed copies of the old single app** open `/`, which forwards to Vocal. Guitar players re-install from `/guitar`.
- **Losing the Home cards** removes the one cross-instrument summary. The instrument tabs already carry their own streak, sessions and My songs.
- **sessionStorage is per tab.** A sign-in started in one tab and finished in another lands on Vocal (the default) instead of Guitar.
