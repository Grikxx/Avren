# Avren music pipeline audit

[Implementation plan](README.md) · Avren 1.0.3 · commit `7af6872` · 31 December 2026

The two symptoms reported on a phone still need hardware reproduction. The findings below distinguish a reproduced failure in a controlled test, a behavior visible in source, and a hypothesis about a symptom. The tests used generated tones, manufactured metadata, local byte fixtures and disposable accounts. No live provider audio, user library or competitor measurements were used.

## What is running today

There is no single executable L0–L10 pipeline to tune. The stage labels in the comments describe several implementations. Instrument the one actually used.

| Path | What runs before audio can start |
| --- | --- |
| Shared player | [`use-player.ts`](../../apps/web/lib/use-player.ts#L635) commits the play intent. [`AudioEngine.command`](../../apps/web/lib/local-audio.ts#L962) promotes a ready spare or [loads](../../apps/web/lib/local-audio.ts#L199) a file, mapped local file, complete IndexedDB copy or stream. Even a stream miss awaits the copy lookup. A title and artist can supply a [JioSaavn hint](../../apps/web/lib/audio-cache.ts#L39). |
| Android | [`PlayerHost`](../../packaging/android/PlayerHost.java#L162) intercepts the WebView request. [`DeviceAudio.serve`](../../packaging/android/DeviceAudio.java#L563) can use a direct hint. Otherwise [`Lookup`](../../packaging/android/DeviceAudio.java#L404) tries eligible JioSaavn, Audius, Piped and local YouTube resolution **serially**. Synthetic IDs stop before Piped. The 4 s mirror deadline starts before the first two calls. The normal job waits up to 16 s in `sources`, the direct retry up to 32 s. These configured ceilings do not measure typical latency. |
| Desktop and deployed web playback | [`media.cjs`](../../packaging/desktop/media.cjs#L22) loads the packaged [TypeScript resolver](../../apps/api/src/device-audio.ts#L148) on the computer. Its typical fresh metadata-backed race schedules Saavn at 0 ms, Audius at 220, Piped at 320, YouTube at 550 and Archive at 850. History, formats, hints, health, synthetic IDs and direct retries change this. The web player uses [the signed-in loopback companion](../../apps/web/lib/audio-cache.ts#L28). Development has a separate API path. |
| Lookahead | [`warm`](../../apps/web/lib/use-player.ts#L283) asks for quality metadata. [`prepare`](../../apps/web/lib/local-audio.ts#L887) can fetch the entire next song and two more. [`remember`](../../apps/web/lib/local-audio.ts#L286) can launch a separate complete fetch of the playing track. These operations have different owners and cancellation rules. |
| Discovery | [Results](../../apps/web/components/studio/browse.tsx#L924) does a local library scan, then requests autocomplete and catalog rows on different timers. [Feed](../../apps/web/components/studio/browse.tsx#L619) can show local picks immediately, then combines provider recommendations, the library profile and related rows. The bridge runs on the device, while [metadata calls](../../packaging/android/MetaProxy.java#L16) still need a network. |

**Why even an initialized YouTube path can be slow.** Android already [prepares the local runtime asynchronously](../../packaging/android/DeviceAudio.java#L46). A fresh fallback still [starts a child process](../../packaging/android/DeviceAudio.java#L434) and [waits for it to finish](../../packaging/android/DeviceAudio.java#L472) before a source can be selected. The [quality endpoint](../../packaging/android/DeviceAudio.java#L609) can return without opening any media. Measure queue wait, runtime preparation, process startup, provider response and first media read separately on the baseline. A quality response cannot establish playback readiness.

## Measured costs

One Linux run on an Intel Core i7-13620H with Node 20.18.1. Each synthetic library contains unique likes across 250 artists, no history or playlists. All rows have equal duration. One warm-up per function, medians of 21 searches for `nigh ride 27` and five runs per ranking step. The profile uses `personalized: true`, rotation 7, then one Profile list in reciprocal rank fusion. Diversity selects 15 rows at λ = 0.78. Timings are in milliseconds, exclude UI and I/O, and measure functions separately.

| Likes | Fuzzy library search | Build taste and rank | Fuse lists | Diversity over all rows | Diversity over first 120 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 500 | 1.6 | 3.1 | 0.6 | 17.3 | 3.9 |
| 2,000 | 6.3 | 9.8 | 1.4 | 71.0 | 4.0 |
| 10,000 | 30.7 | 54.2 | 9.8 | 352.3 | 3.9 |

[`recommend`](../../apps/web/lib/recommend.ts#L448) appends the remaining catalog after its first 30 picks. [`mmrSelect`](../../apps/web/lib/taste-brain.ts#L125) repeatedly normalizes artist names while comparing remaining tracks to previous picks. Limiting the input to 120 demonstrates the cost of that step. It does **not** establish equivalent recommendation quality. Compare a balanced shortlist to the full ranking before adopting the limit.

With a mocked song available at 0.3 ms and artwork deliberately held for 500 ms, [unified search](../../apps/web/lib/device-search.ts#L70) returned its one song at 506.3 ms. This excludes the UI's [90 ms timer](../../apps/web/components/studio/browse.tsx#L965). Proving that the delay propagates is the point of this test. It gives no estimate of actual provider speed.

## Playback findings

### P0 · Notification Play can report success while silent

**Reproduced in the renderer.** Pause a playing generated tone. Make the active element's `play()` return a permanently pending promise, then dispatch `avren-transport` with action `play`. At 600 ms both elements were paused at unchanged positions. The latest native session payload said `playing=true, buffering=false`. At 3.6 s the session had reached buffering, still without playback. This deliberately exercises a stalled renderer. It does not prove how often Android causes a stall.

**Source.** [`execute`](../../apps/web/lib/use-player.ts#L670) publishes intent before `play()` settles. The [progress check](../../apps/web/lib/local-audio.ts#L550) is a JavaScript timer at 2.2 s. [`PlaybackService.control`](../../packaging/android/PlaybackService.java#L100) wakes the CPU for up to 25 s when paused and dispatches JavaScript without a command receipt. The [listener](../../apps/web/lib/use-player.ts#L1056) can ignore a command when unready, remote or empty. A [missing static host or snapshot](../../packaging/android/PlaybackService.java#L276) stops the service. The [paused lease](../../packaging/android/PlaybackService.java#L36) is one hour. [Renderer loss](../../packaging/android/PlayerHost.java#L137) releases it. Restoring [the JS queue](../../apps/web/lib/use-player.ts#L1239) needs a running UI.

There is also a [60-second branch](../../apps/web/lib/local-audio.ts#L970). After that threshold, a nonlocal uncached online stream with less than one second buffered and no complete copy can reopen immediately. With more data it can resume the old resource. Test at 59 s and 61 s with 0.5 s and 1.5 s buffered, with and without a complete copy. Check advancement past the end of the old buffer. A brief sound followed by a stall is a failed recovery.

**Fix and prove.** Separate accepted, buffering and advancing states. Implement native playback ownership and explicit resumption. Test both a lost message and a delivered message with a stuck decoder. The latter is the only case simulated above.

### P0 · A failed suggestion rewards the artist

**Reproduced in the renderer.** Play a 60 s suggested fixture with caching and preload off. After 0.6 s, break its media source and return 502 for all retries of that ID. The queue advanced, the ID entered quarantine, and the intercepted feedback body contained `feedback="completed"` and `seconds=0`. The mock intercepted the request before any server write.

[`failure`](../../apps/web/lib/use-player.ts#L1031) flushes elapsed time, then calls `step(1, true)`. For counted plays [`step`](../../apps/web/lib/use-player.ts#L843) interprets this as completion. [`flushTime`](../../apps/web/lib/use-player.ts#L922) sends a second update and [`computeReward`](../../apps/api/src/bandit.ts#L39) assigns +0.85. Repeat-one can also select the failed track again through [`adjacent`](../../apps/web/lib/playback.ts#L95).

**Fix and prove.** Give failures a distinct terminal reason and one event ID. Preserve actual elapsed time. Require zero completed or skipped rewards on failure, interruption, cancellation and transfer. A failed auto-advance must honor sleep, skip known failed items and stop after a bounded number of distinct attempts.

### P0 · Distortion has multiple testable causes

**Reproduced signal overload.** With a mono WAV test tone sampled at 8 kHz with peak 30,000/32,768, volume 76%, flat EQ, headroom on and balance +1 to engage effects, the post-mix analyser peaked at 0.702 at 0 dB preamp and 1.356 at +6 dB. The latter exceeded nominal full scale. This measures the Web Audio graph before device output. It does not prove audible clipping at the speaker. The default Android path initially bypasses the graph.

**Source.** [`settings`](../../apps/web/lib/local-audio.ts#L774) compensates for the largest EQ boost only. Positive preamp, normalization, summed decks and echo can add gain. Compression defaults to ratio 1. After attachment, disabling all effects leaves `routed` true. [`endFade`](../../apps/web/lib/local-audio.ts#L767) resets the outgoing deck and jumps the active gain to one. The [volume-only path](../../apps/web/lib/use-player.ts#L635) changes one element, including during a two-deck fade. These are candidates for discontinuities. Underruns, output route changes and corrupt media remain separate hypotheses.

**Reproduced transport defect on the TypeScript path.** Call [`openAudio`](../../apps/api/src/device-audio.ts#L277) with `bytes=8-11` and a stub returning audio. It accepted both `200` without a range and `206 bytes 0-3/16`. [`deviceAudio`](../../apps/api/src/device-audio.ts#L374) forwards response headers. Android already [checks the start offset](../../packaging/android/DeviceAudio.java#L654) and [`AudioBody`](../../packaging/android/AudioBody.java#L44) protects reconnects within one stream. Separate decoder requests can outlive a [20-minute cache entry](../../packaging/android/DeviceAudio.java#L500). Neither a provider name nor an ID is a byte identity.

**Fix and prove.** Test the dry path independently of effects. Pin each decoder resource across ranges. Reject mismatches before the decoder. Capture underruns and pre-output peaks separately. See the [audio test matrix](README.md#audio-integrity).

### P1 · Early Next discards work

**Reproduced in the renderer.** Hold track B's background response while A plays, tap Next, then release B. The trace showed a `fetch` for B at `bytes=0-` followed by a `media` request for B at `bytes=0-`. This establishes two starts. It does not imply two complete transfers. [`Deck.load`](../../apps/web/lib/local-audio.ts#L255) waits for [`response.blob()`](../../apps/web/lib/audio-cache.ts#L250). [Promotion](../../apps/web/lib/local-audio.ts#L1008) requires that the spare is no longer pending. Otherwise it is reset.

**Fix and prove.** Transfer ownership of one buffered source on tap. Assert one origin read per overlapping span, including an explicit download started during playback. Measure speculative bytes that never get played.

### P1 · A resolved candidate can be unusable

**Source.** The [desktop race](../../apps/api/src/device-audio.ts#L239) records the winner before [opening the actual media](../../apps/api/src/device-audio.ts#L381). Android [returns the first source list](../../packaging/android/DeviceAudio.java#L410) and [can evict the oldest in-flight job](../../packaging/android/DeviceAudio.java#L513) without knowing whether it is audible work. The client can stack [19 s startup waits](../../apps/web/lib/local-audio.ts#L591), [16 s whole-file rescues](../../apps/web/lib/local-audio.ts#L625) and a [40 s direct-retry watchdog](../../apps/web/lib/local-audio.ts#L735). The timers overlap in some paths. Do not add them into a claimed worst-case measurement.

**Fix and prove.** Track metadata, first validated bytes, decoder readiness and output separately. Use one request deadline and one playback priority. Stub a fast lookup with invalid media and a slower usable source. The bad source must never become the preferred route.

## Search and suggestion findings

Each row includes a regression case. P0 items block release of the corresponding path. P1 items block rollout of the new engine.

| Priority and evidence | Observable behavior and cause | Fix and regression case |
| --- | --- | --- |
| P0 · reproduced | [Search deeper in All](../../apps/web/components/studio/browse.tsx#L1058) calls [`/search/all`](../../apps/api/src/index.ts#L642). [`unifiedSearch`](../../apps/api/src/hypersearch.ts#L137) ignores `_ytSearch`. With all other sources empty, a supplied YouTube callback returning a unique song ran **zero times**. Individual categories have a different path. | Use a supported device catalog adapter for explicit YouTube and long-tail lookup. Assert one invocation and exactly one new result in All and Songs. Count new recordings after deduplication. |
| P0 · reproduced | The [device search guard](../../apps/web/lib/device-search.ts#L99) drops an album-only success. Artwork alone returns zero rows, names Saavn as a source and [reports a healthy result](../../apps/web/lib/device-search.ts#L226). The [caller](../../apps/web/lib/search-client.ts#L110) accepts that object. | Publish independent entity batches. An album must survive every other source failing. Artwork cannot declare a catalog hit. |
| P0 · reproduced | A failed [`saavnCall`](../../apps/web/lib/device-meta.ts#L94) returns undefined. [Autocomplete](../../apps/web/lib/search-client.ts#L152) caches an empty list for ten minutes. Retrying the same query after recovery yielded `[]` while a fresh prefix yielded the correct title. | Distinguish success-empty, canceled, timeout and unavailable. Cache only confirmed empties briefly. Retry the exact prefix immediately after recovery. |
| P0 · reproduced | [`fetchUnifiedSearch`](../../apps/web/lib/search-client.ts#L107) shares work tied to its first caller's signal. Abort it and immediately reissue the same query with a live signal. Both rejected with `AbortError`. [Unkeyed rows](../../apps/web/components/studio/browse.tsx#L966) can also remain clickable after a query changes. | Give each subscriber a lifetime, each request its own controller and each display a generation. Test A → B → A, tab switching, refresh and a late reply while tapping. |
| P0 · reproduced | [Query normalization](../../apps/web/lib/fuzzy-search.ts#L6) and [recording keys](../../apps/web/lib/canonical.ts#L37) delete all combining marks. `दिन` and `दीन` both normalize to `दन`. The [sorted query key](../../apps/web/lib/search-client.ts#L71) also returned the cached `Orchid Blue` response for `Blue Orchid`. | Keep script marks and word order in primary keys. Use folded and reordered aliases only for recall. Test exact top results, artwork and source isolation for both pairs. |
| P0 · reproduced | For fixture ID `ABCD1234` the [device](../../apps/web/lib/device-meta.ts#L186) produces `sv_mHlMRKpu` and the [API](../../apps/api/src/search-mesh.ts#L31) produces `sv_0d5i8qCH`. [Merge](../../apps/web/components/studio/browse.tsx#L1065) and some exclusions compare IDs only. | Keep both aliases, use a typed provider reference and group by verified recording. Test one result, one like, one hide and no broken legacy queues. |
| P0 · reproduced | [Seed resolution](../../apps/web/lib/rec-engine.ts#L90) picks the first result with a source hint. A stub returning only a different title and artist passed the wrong ID to both radio and related calls. | Require a verified recording or fall back to an artist-level seed. An unrelated first match must never enter the radio request. |
| P0 · reproduced at engine boundary | [Feed cache](../../apps/web/lib/rec-engine.ts#L205) returned an excluded ID on a second call with the artist also muted. Its key omits owner, exclusions, mute state, daypart, novelty and limit. [The final UI](../../apps/web/components/studio/browse.tsx#L638) filters some IDs again, but provider rows can bypass [profile negatives](../../apps/web/lib/recommend.ts#L358). | Cache candidates separately. Apply exclusions across all aliases after merging and on every read, including Replay, Home and station refill. Switch accounts and change a mute while results are in flight. |
| P0 · source | [Pause history](../../apps/web/lib/studio.tsx#L99) guards recent searches. [Search writes](../../apps/web/lib/search-client.ts#L118), [feed disk writes](../../apps/web/lib/rec-engine.ts#L64), [track quarantine](../../apps/web/lib/use-player.ts#L144) and [canonical hints](../../apps/web/lib/canonical.ts#L92) lack equivalent owner and private boundaries. Segment requests [lack a privacy check](../../apps/web/lib/use-player.ts#L333). | Use per-owner namespaces. Switch privacy mid-request, inspect storage and verify no new private query, derived profile, provider hint or optional network request survives. |
| P1 · source | [Feed profile](../../apps/web/components/studio/browse.tsx#L442) freezes after initial seeds until day change or sync refresh. [Picker](../../apps/web/components/studio/browse.tsx#L725) persists dismissal but keeps selections in component state. [Device feed](../../apps/web/lib/rec-engine.ts#L224) waits for seed lookups and all fast channels, then sometimes similar artists. | Persist confirmed picks for the owner, update the profile on meaningful feedback, publish ready local rows first. Reopen after a cold launch and verify picks, immediate hides and stable queue order. |
| P1 · source | [Failure quarantine](../../apps/web/lib/use-player.ts#L1031) can suppress a track globally for a day after a transient outage. [`visible`](../../apps/web/components/studio/browse.tsx#L664) reads it from storage without a reactive revision. | Separate temporary provider health from unavailable recordings and taste. Simulate airplane mode, recovery and a later successful replay. |

## Coverage of the existing tests

[`check-android.cjs`](../../scripts/check-android.cjs#L55) runs Chromium with a mobile user agent and generated audio. It dispatches a DOM event, mocks the native endpoints and simulates one stalled `play()`. [`check-youtube.cjs`](../../scripts/check-youtube.cjs#L44) uses synthetic responses. Neither launches an Android service. [`CheckAudioBody.java`](../../scripts/CheckAudioBody.java#L43) checks byte continuity and failure handling on a local HTTP server. It does not decode any samples.

The renderer probes used the existing static export and a fresh browser context per case. For each test, intercept all requests, serve only local assets and mocks, use `AvrenLocal/2 AvrenPlayback/1`, and inspect the two elements, session header and request bodies. Never inject faults into a listener's session. [Replay the experiments](experiments.md).
