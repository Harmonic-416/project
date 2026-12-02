# Tasks

Implemented outside the Guitar-only iteration loop, at the team's request after the professor's feedback.

## 1. app-shell

- [x] 1.1 `app/vocal.html`, `app/guitar.html`, `app/src/entries/{vocal,guitar}.jsx`: one page per app, each importing only its own instrument tab.
  Verified by: `vite build --manifest`. The Guitar page's static graph has no OpenSheetMusicDisplay, and the Vocal page's has no AlphaTabApi.
- [x] 1.2 `app/src/shell/appRoute.js` + `app/src/entries/root.js` + `app/index.html`: the bare address forwards, keeping the query and hash; `linkElsewhere` forwards a link that reached the wrong app.
  Verified by: `app/tests/appRoute.test.js`.
- [x] 1.3 `app/src/shell/AppShell.jsx` (from `App.jsx`): screens main / account / friends; the `onNavigate` mapping; share-link, invite and sign-in-error pickup; `sessionStorage['harmonic.app']`.
  Verified by: `app/tests/appShell.test.jsx`.
- [x] 1.4 `app/src/shell/AccountPage.jsx` + `app/src/ui/SubPage.jsx`: sign in, account, Friends, shared attempts; the other instrument's attempts open the other app.
  Verified by: `app/tests/appShell.test.jsx`.
- [x] 1.5 `shareUrlFor` builds `/vocal?attempt=…` and `/guitar?attempt=…&instrument=guitar`.
  Verified by: `app/tests/sharedAttempt.test.js`.
- [x] 1.6 Remove Home (`HomeTab`, `ProgressSection`, `MyFilesSection`), the bottom tab bar and its CSS, and the "Home" wording in user-facing copy.

## 2. onboarding

- [x] 2.1 `Welcome.jsx` per app (sections of that app; "Tune up first" / "Warm up first" / "Just look around"); `OnboardingProvider` passes `instrument`.
  Verified by: `app/tests/onboarding.test.jsx` and `app/tests/onboardingApp.test.jsx`.

## 3. pwa-infra

- [x] 3.1 `public/{vocal,guitar}.webmanifest`, VitePWA `manifest: false`, `ignoreURLParametersMatching`, `navigateFallbackDenylist`; `vercel.json` rewrites and no-cache headers for both manifests.
  Verified by: a `vite preview` click-through with the service worker in control:
  - `/` goes to `/vocal`;
  - `/?attempt=…&instrument=guitar` goes to `/guitar`;
  - a bounced sign-in returns to the Guitar Account page with its message;
  - `/guitar?attempt=<sung attempt>` goes to `/vocal`;
  - `/?invite=…` opens Friends;
  - no reload loop.

## 4. Repo rules

- [x] 4.1 CLAUDE.md: invariant 7 becomes "Two apps, one codebase"; update the Layout table and the never-touch note for `vercel.json`.
