# Design Document for Harmonic — Milestone 6

**Last Updated: Milestone 6 (Wednesday, December 2, 2026)**

*This document describes what changed after M5 and why: Harmonic is now **two separate apps**, Harmonic Vocal and Harmonic Guitar, and each one is built around practising **a segment of a song (a range of bars)** instead of the whole song. It is a retrospective as much as a design: it records what we learned about our audience, what we removed, and where AI helped and fell short. The stack, the schema and listening on the device are as described in the [M4 design document](M4-design-document.md), and the Vocal visual system is as described in the [M5 design document](M5-design-document.md).*

### Changes since Milestone 5 at a glance

| Area | At M5 (Nov 12) | At M6 (Dec 2) |
|---|---|---|
| Audience | One app for every beginner musician | **Vocal:** singers in vocal groups. **Guitar:** beginners practising a song (Section 1) |
| Product | One app with a shared Home and a tab bar | **Two apps**, `/vocal` and `/guitar`, each installable by itself (Section 2) |
| Unit of practice | The whole song | **A segment**: any range of bars, from 2 measures to the entire song (Sections 3.3 and 4.2) |
| Vocal song screen | Three mode cards: Listen, Wait for me, Trouble spots | The score, a bar picker and one **Sing / Play** bar (Section 3.5) |
| Vocal progress | A streak and stars per song | A **Segment library**: every saved segment with its last score, best score, tries and trend (Section 3.4) |
| Vocal Songs page | A song could appear two or three times | **One list**, each song once, with its shared rehearsals on its card (Section 3.5) |
| Guitar song screen | Bars had to be found again after every mode switch | A **Practice section** that is picked once and can be saved; a bandmate's take can be played against (Section 4.2) |

---

## 1. Introduction: Our Audience Was Too Broad

Harmonic began as an app for all beginner, learning musicians. As we iterated, the two halves of the app moved apart:

- **Guitar** stayed tailored to beginners practising a song.
- **Vocal** followed our own experience and the feedback we could get. Two of us are experienced singers in group settings, and so was every singer who gave us feedback. Without planning to, the Vocal side became an app for **vocal groups**.

In M5 we tried to make the app cohesive again by forcing parallel features and exercises on both sides. The whole app suffered: features existed because the other instrument had them, not because a user needed them.

In our milestone discussion we agreed that targeting one scenario, and only that scenario, would have made a more successful app. So at M6 we present Harmonic as **one company with two independent projects**. The rest of this document takes them one at a time.

---

## 2. Two Apps, One Codebase

Vocal and Guitar are now two applications, each at its own address, with no shared home screen and no bottom tab bar.

| URL | What opens |
|---|---|
| `/vocal` | **Harmonic Vocal**: Songs / Learn / Compose |
| `/guitar` | **Harmonic Guitar**: Songs / Learn / Exercises / Tuner |
| `/` | No screen. It forwards to `/vocal`, or to `/guitar` for a link that names guitar. |

- **Each app installs separately**, with its own manifest, start URL and scope, and loads only its own instrument's code.
- **Each app has its own account page** (sign in, friends, shared attempts), opened from the account chip in the header.
- **Old links still work.** Share, rehearsal and invite links made before the split forward to the right app.
- **The code is still one repository.** The build has three pages (`vocal.html`, `guitar.html` and a forwarding `index.html`), and `src/shell/AppShell.jsx` replaces the old `App.jsx`. The repo rule "One app, not two" became "Two apps, one codebase".

![The Harmonic Vocal Songs page: Songs, Learn and Compose tabs, a "What do you want to sing today?" hero, and three cards: Search songs, Practice sessions and Segment library](images/m6-vocal-songs-home.png)

*Figure 2.1. Harmonic Vocal opens on its own Songs page. The Segment library has a card of its own beside Search and Practice sessions.*

---

## 3. Harmonic Vocal

### 3.1 Who It Is For

Harmonic Vocal is for **vocal singing groups**: a cappella groups and choirs whose members each have to learn one part of an arrangement on their own time.

**The obstacle to success is trust.** A member will use the app for a week. A group will use it for years if its leaders require it. If the leaders understand what the app does for their rehearsals, they will trust it enough to make it part of how every member prepares, and that is what gives us recurring users. We earn that trust by understanding the problems that an AI reading a feature request can't understand, because we have stood in those rehearsals ourselves.

### 3.2 What We Learned

1. **Users don't know what they want.** They tell us what to add, not what is wrong. In retrospect we should have collected metrics on which screens they actually use most, and grouped their feedback into a few big themes. The usage analytics added after M5 (time per screen per day for signed-in users) are the start of that.
2. **AI implements; it doesn't extrapolate.** Given a request, it builds the request. It was leaning on our own experience as singers, mixed with outside feedback, that made the product fit its users.
3. **Define the niche early.** Ours is now vocal singing groups. We should have chosen it much sooner.

### 3.3 From Requests to Problems

Our strategy was to take the feedback from student organisation leaders and read it in the context of our mission. The mistake we made first was the simple one: add everything they said, literally, and hand each request to AI to implement. That is how the Vocal tab reached the "conglomeration of features" described in the M5 document. What we failed to do was solve the overarching problem each complaint was signalling.

When we went back to the problems, there were three, and we knew all of them first-hand:

| The problem | What singers do today | What Harmonic Vocal does now |
|---|---|---|
| **Disorganised recordings.** Learning a part alone means a Voice Memos list full of unnamed clips. | Scroll through recordings to find the right eight bars | A saved segment names itself by song, part and bars, and one tap reopens the song on those bars |
| **Cluttered sheet music.** A full score shows every part and every bar at once. | Squint at one line of a seven-part score | Only your part, only the bars you picked, highlighted on the score |
| **Knowing my progress on my part.** | "I can always mark the places where I think I'm pitchy, but the only feedback I have over time is my ears, and that is very subjective." | Every take of a segment is scored, and the library shows the last score, the best score, the number of tries and the trend |

All three have the same answer: **let the singer practise the segments that give them trouble.**

### 3.4 Segments

A segment is a range of bars in one part of one song. It can be 2 measures, 10 measures or the entire song. This is the one feature we watched singers stay in for three hours, so M6 was spent perfecting it and removing what stood around it.

**Picking bars.** Tap a bar on the score, then another, to make a range (Shift-click and drag also work, and so do the From / to boxes under the score). The selection is shaded on the score and labelled, and the two main buttons change to say exactly what they will do: "Sing bars 2–4" and "Play bars 2–4". A strip under the score offers **Loop**, **To end** and **Save**.

![A song open in Harmonic Vocal with bars 2 to 4 shaded on the score, a strip reading "Bars 2–4" with From and to boxes and Loop, To end and Save buttons, and the main buttons reading "Sing bars 2–4" and "Play bars 2–4"](images/m6-vocal-select-bars.png)

*Figure 3.1. Picking a segment. The screen holds the score, the bar picker and one Sing / Play bar. Compare the M5 song screen in Figure 3.3.*

**A take of a segment** starts with a one-bar count-in and is scored on those bars only. It never counts as the song's best score, and history labels it "Bars 5–8 only".

**Saving.** After a take, each trouble spot on the take card has a Save button (and Save all), named from the take, for example "Bar 7 · flat on G5". Any selection can also be saved by hand with the Save button on the strip.

**The Segment library** lists the saved segments across all songs, weakest first. Each row shows:

- the **song and the part** (for example *Northern Downpour · Baritone*);
- the **bars**;
- the **last** and **best** score, and the number of **tries**;
- a **trend line** of the scores, against a dotted line at 90%;
- how close the segment is to **mastered**: a segment is mastered after 3 takes at 90% or better, shown as "2/3 at 90%+";
- a **Practise** button, which reopens the song on those bars.

![The Segment library with three saved segments: Northern Downpour, Baritone, bars 140–173 (last 91%, best 93%, 3 tries, 2/3 at 90%+); Northern Downpour, Baritone, bars 50–59 (last 92%, best 92%, 4 tries, 1/3 at 90%+); and Space Oddity, Solo 2, bars 20–26 (last 95%, best 97%, 7 tries, 2/3 at 90%+). Each row has a trend line and a Practise button](images/m6-vocal-segment-library.png)

*Figure 3.2. The Segment library, from one of our own accounts. Every row is a range of bars, not a song: a 34-bar section, a 10-bar section and a 7-bar solo line. The trend line is the answer to "am I getting better at my part?"*

**Where segments are kept.** Signed in, they are rows in the `practice_section` table (migration `0029_practice_sections.sql`), readable and writable only by their owner, the same pattern as `practice_run`. Signed out, they stay in the browser and move to the account on first sign-in.

**The playhead.** A thin line driven by the audio clock now glides across the score in place of the jumping green cursor, so the singer can see where they are inside a short segment.

### 3.5 What We Removed

Narrowing the use case let us remove features, which M5 had refused to do.

- **The three mode cards.** The original song screen was sheet music plus three modes: **Listen**, **Wait for me** (the score waits until you sing the right note) and **Trouble spots** (wrong notes are marked as you sing), each colouring the notes its own way. Once the screen had a record button that scores a take and marks the trouble spots afterwards, the three modes were obsolete, and they were extra noise for the user. Vocal now practises one way: **Sing** (sing along and get a score) or **Play**.
- **Duplicate songs.** A song you had uploaded could appear under My songs and again as a "Shared rehearsal" card. There is now one Songs list with each song once, and a shared rehearsal is a button on its song's card.
- **The shared Home** and its cross-instrument cards, removed with the split (Section 2).

![The M5 Vocal song screen: a toolbar, three large mode cards for Listen, Wait for me and Trouble spots, a Settings button, the score, the player and a Record attempt button](images/m5-vocal-song-screen.png)

*Figure 3.3. Before: the M5 song screen, with the three mode cards above the score. After: Figure 3.1.*

**Bare bones, with the settings still there.** The interface is kept as plain as possible, but nothing a power user relied on is gone. Part, accompaniment, lyrics or solfège, metronome and tempo are still in the Settings sheet, and export is still in the ⋯ menu. The segment turned out to be the abstraction that keeps the screen clean: "which bars" is the only question the main screen has to ask.

---

## 4. Harmonic Guitar

### 4.1 The Barrier

> When I would sit down to learn a song, Harmonic could show me the tab and the score I was playing. But I still had to decide which bars to work on, remember where they started, and find them again after switching modes or reviewing a take. If I only had ten minutes to practise, I was spending most of that time setting up the same exercise again. And the next time I opened the app, I would have to repeat the process, because none of my work was saved.
>
> — James, on practising guitar in Harmonic at M5

The app showed the music, but the set-up cost of every practice session fell on the guitarist.

### 4.2 The New Workflow

The guitarist now picks the bars **once** and stays on them:

1. **Select** the bars that keep giving trouble: drag across the tab, or choose a line or a bar range from the **Practice section** box.
2. **Listen** to them.
3. **Slow them down** with the tempo setting.
4. **Record a take**, then retry the same bars without losing the place. The passage stays selected across Listen, Wait for me and Trouble spots, and **Save passage** keeps it for next time.

![House of the Rising Sun open in Harmonic Guitar: Listen, Wait for me and Trouble spots mode cards, the tab with bars 6 to 10 shaded, a player, and a Practice section box set to "Line 2 · Bars 6–10" with a Save passage button and a Loop selection checkbox](images/m6-guitar-practice-section.png)

*Figure 4.1. A practice section in Harmonic Guitar. Bars 6–10 are selected once and stay selected when the mode changes. Guitar keeps the three practice modes that Vocal removed.*

**Practising with a bandmate.** A song can now be rehearsed together. Any take a bandmate sends can be brought into a practice session, so the guitarist plays their part against the bandmate's.

### 4.3 What Worked and What Didn't

**What worked best** was seeing a missed note and being able to do something about it right away. A low score alone says nothing about where the problem is. In the same spirit, a bandmate can point to a specific bar in a take, where before they could only leave one overall comment.

**The weak spot was accuracy.** Live scoring could miss fast notes, or individual strings in a rolled chord, and then give bad advice. A tab generated from audio still needed a guitarist to check it.

### 4.4 What's Next

With the current tools, the next step is to give guitarists a song of their own choosing and watch them use Harmonic without guidance. We will look for where they get stuck and what about that phase caused the problem. How musicians move through the workflow will tell us whether Harmonic gives them a reason to come back.

---

## 5. How AI Helped and Fell Short

| | Helped | Fell short |
|---|---|---|
| **Building the apps (Claude Code)** | Fixes and regression checks were faster to build and run, so we could try more ideas | We still had to play and sing through the app to see whether a change solved the problem |
| **Deciding what to build** | It implemented any request we gave it | It implements; it doesn't extrapolate. It could not tell us that several requests were signalling one problem (Section 3.3) |
| **In the product (audio models)** | Isolating the guitar, estimating notes and beats, checking recorded takes | The estimates could still produce a tab that sounded wrong, or mark a note as missed when it was played correctly |

Playing, singing and listening ourselves stayed a necessary step whenever AI wrote the code or made the estimate.

---

## 6. Known Gaps and Next Steps

- **Usage metrics came late.** Time per screen per day is now recorded for signed-in users, and a per-session view is in review. We should have had both before deciding what to build in M4 and M5.
- **Group leaders are not yet served directly.** The leader's trust is the obstacle in Section 3.1, but nothing in the app is built for a leader yet, such as seeing which members have practised which segments.
- **Segments are not yet tested with a real voice on a real phone,** in Safari or Firefox, or on scores with repeats (those are unit-tested only).
- **Vocal's Wait for me and Trouble spots code is still in the repository,** unreachable from the Vocal screen, because Guitar uses the same components.
- **Guitar's song list still shows rehearsals as separate cards.** The one-list change in Section 3.5 was made for Vocal only.
- **Guitar accuracy** on fast notes and rolled chords (Section 4.3), and an unguided test with guitarists (Section 4.4).
