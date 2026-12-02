# Separate Vocal and Guitar Apps

## Why

Harmonic has been one app with four areas behind a bottom tab bar (Home, Guitar, Vocal, Social), and a shared Home screen that mixed both instruments' practice. In our milestone discussion with Prof. Shuai Mu, we said the app tries to serve two scenarios at once. He agreed, and added that if we had targeted one scenario and that scenario only, we would likely have a more successful app at this point.

A singer who opens Harmonic should land in a singing app, and a guitarist in a guitar app. Neither should have to read past the other instrument first. Once each instrument stands on its own, a Home screen that summarises both no longer makes sense.

## What Changes

- **Two apps, two addresses, one codebase.** Vocal is at `/vocal` and Guitar at `/guitar`, on the same site and the same deploy. Each is its own HTML page with its own entry module, and each loads only its own instrument's code.
- **No shared Home, no bottom tab bar.** Each app opens on its own instrument tab, whose top bar of sections (Songs, Learn, …) is the app's navigation.
- **An Account page per app**, opened from the account chip already in each instrument's header. It holds:
  - sign in;
  - the account card;
  - a way into Friends;
  - the attempts friends sent you and you sent them.

  An attempt for the other instrument opens in the other app.
- **The bare address forwards.** `/` has no screen; it sends you to Vocal, or to Guitar for a link that names guitar. Old share, rehearsal and invite links keep working. Sign-in still returns to the bare address, which the Supabase and Google allow-lists already hold, and it brings you back to the app you left.
- **New share links point into the right app:** `/vocal?attempt=…` and `/guitar?attempt=…&instrument=guitar`.
- **Each app installs separately.** Each has its own web manifest (id, name, start URL, scope): "Harmonic Vocal" and "Harmonic Guitar".
- **Each app welcomes you to itself.** The first-run welcome names that app's sections and offers its setup step (Guitar: tune up; Vocal: warm up) or "Just look around".
- **Removed with Home:**
  - the cross-instrument "Continue practice" and "Working on" cards;
  - the quick-practice cards;
  - the Home "My Files" list.

  Each app already has its own My songs list, streak and practice sessions.

## Capabilities

### New Capabilities

- `app-shell`: two apps at separate addresses, the forwarding bare address, links and sign-in reaching the right app, and the per-app Account page.

### Modified Capabilities

- `onboarding`: the welcome is per app, not a choice of instrument (first-run-onboarding's "One-screen welcome with instrument choice").
- `pwa-infra`: two installable apps instead of one ("Installable PWA Shell").

## Impact

- **New code:**
  - `app/vocal.html` and `app/guitar.html`;
  - `app/src/entries/`, `app/src/shell/` (`AppShell`, `AccountPage`, `appRoute`) and `app/src/ui/SubPage.jsx`;
  - `app/public/{vocal,guitar}.webmanifest`.
- **Changed code:**
  - `app/index.html` (now only the forward);
  - `app/vite.config.js` (three inputs, clean-URL dev/preview rewrite, static manifests, service-worker matching);
  - `vercel.json` (rewrites);
  - `ui/onboarding/Welcome.jsx` and `OnboardingProvider.jsx`;
  - `tabs/social/SocialTab.jsx` (a way back);
  - `tabs/vocal/share/sharedAttempt.js` (`shareUrlFor`);
  - user-facing copy that said "Home".
- **Removed:** `App.jsx`, `main.jsx`, `tabs/home/HomeTab.jsx`, `ProgressSection.jsx` and `MyFilesSection.jsx`.
- **Guitar:** no changes under `app/src/tabs/guitar/` except one sentence of copy in `learn/LearnTab.jsx` ("Sign in on Home" → "Sign in"). The tab gets the same props, and its existing `onNavigate('home')` calls now open the Account page.
- **Not touched:**
  - `src/lib/`, `worker/`, `supabase/migrations/`, `.github/workflows/`;
  - the frozen files;
  - the Supabase auth redirect allow-list and the Google OAuth client.
- **Repo rules:** this reverses CLAUDE.md invariant 7, "One app, not two". That is a human decision, made by the team after the professor's feedback. CLAUDE.md is updated in the same change.
