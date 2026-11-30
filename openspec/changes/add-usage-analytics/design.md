## Decisions

### Aggregate rows, bounded growth

`usage_day` has primary key `(user_id, day, screen)`, so it grows by at most users × days × 16 screens. Each flush
upserts today's row (`seconds +=`, `visits += 1` on a new visit). `fillfactor = 70` leaves room for those updates
to stay HOT. Measured size is about 175 bytes per row with its index (docs/usage-analytics.md).

### The server decides who, when and what

`record_usage` is `security definer`, uses `auth.uid()` and refuses a null one, takes the day from the server clock,
clamps each call to 0–90 seconds, the day to 86,400 seconds and visits to 10,000. The screen is checked by a check
constraint naming the 16 screens; `USAGE_SCREENS` in `src/lib/usage.ts` is the same list and a test compares the
two. Clients get `select` on their own rows only; `anon` gets nothing.

`day` is the America/New_York date, not UTC: with UTC, evening use on the east coast lands on the next day, which
splits one sitting into two "active days" and inflates the returning-users number.

### What counts as active

Signed in, a screen reported, the tab visible, and a pointer, key, wheel, touch or scroll event within two
minutes. Idle time is credited only up to two minutes after the last touch. This undercounts long hands-free
playing; practice runs remain recorded in full elsewhere.

### Sending

Time is kept per screen in memory and sent at most once a minute on a 15-second tick, on a screen change (the
screens left behind), and on `visibilitychange` to hidden, `pagehide` and sign-out. The last three use a plain
`fetch` with `keepalive` and the last known access token, started synchronously in the event handler, so the
request survives the page. A failure puts the seconds back (capped at 90 per screen) and backs off from one
minute doubling to 15. Offline, nothing is sent. Nothing throws or renders.

### Screens

Named after the app's structure: the four tabs, Guitar's and Vocal's sections, and the main views inside Songs. Each
tab reports its own screen with `useUsageScreen`; GuitarSong reports Songs' views itself, since only it knows
whether the library, a song, its sessions or a shared attempt is showing.
