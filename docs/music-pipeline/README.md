# Avren’s next on-device music pipeline

[Current implementation status and next-agent instructions](HANDOFF.md)

**Proposed replacement for Avren 1.0.3 · Android first, then desktop and web**

**Make the next likely play ready before the tap.** For an unexpected tap, start the requested source immediately. Keep the current audio protected while the device searches, ranks and prepares what comes next. On Android, the playback service must be able to resume music even when the app’s screen and WebView are gone.

[Evidence and source locations](audit.md) · [Repeat the offline experiments](experiments.md) · [Implementation order](#implementation-order) · [Release gates](#release-gates)

## Where to start

| Priority | Finding | First engineering change |
| --- | --- | --- |
| 1 · Reliable sound | A stalled Play can report success while silent. A processed test tone exceeded full scale. | Verify actual progress on [notification resume](#notification-resume) and isolate [three possible causes of crackle](#audio-integrity). |
| 2 · YouTube and Next | Android can queue unrelated lookups ahead of YouTube. Early Next requested the same starting bytes twice. | [Dispatch the requested provider immediately](#youtube-starts-at-the-tap) and [reuse the pending read](#getting-to-the-first-audible-sample). |
| 3 · Search | Deeper search in All skipped YouTube. Slow artwork delayed a ready song by about 500 ms in a controlled test. | [Return local matches first](#search) and append each successful source as it arrives. |
| 4 · Suggestions | A failed track sent a completion event. One diversity step took 352 ms over 10,000 synthetic candidates. | [Correct the learning signal](#suggestions), serve saved rows immediately and test a diverse shortlist. |

The [audit](audit.md) links each finding to its implementation and separates measured effects from possible causes. The [delivery sequence](#implementation-order) groups fixes that can ship together.

## What success sounds and feels like

- [Show each song once](#one-song-one-result). If JioSaavn, YouTube and a download all offer the same recording, display one row backed by the fastest eligible copy.
- Tap a prepared track and hear the requested recording within **100 ms**. Tap Next during a preload and keep every usable byte already received. A fast wrong version counts as a failed play.
- Type or paste a link and see useful matches from the device within **100 ms** when it has relevant data. Artwork and slow providers can arrive later. A new query must never leave the previous song under the user's finger.
- Open Discover and see a playable selection from a local snapshot on the first frame when resident. A new listener gets useful starter choices. Hide a song and all verified aliases disappear immediately from automatic recommendations.
- Pause, lock the phone, use other apps and resume from system controls at the saved position. A stalled decoder must never leave a permanent Pause button over silence.

### Proposed performance targets

These are targets to qualify on hardware. The [baseline](audit.md#measured-costs) contains the measurements actually taken. Use p95 for each row unless specified. Report p50, p95, p99, sample count, failures and timeouts separately by device, output route, source, network and readiness **at tap time**.

| Experience | Target | What counts |
| --- | ---: | --- |
| Tap, keystroke or transport acknowledgement | ≤16 ms at 60 Hz | Next presented frame or command receipt. This is a responsiveness metric only. |
| Prepared playback, including an eligible prepared YouTube item | ≤100 ms, p99 ≤180 ms | Input to correct audio at the output. Warm speaker or wired route, focus available. |
| Complete local file or download with no prepared decoder | ≤150 ms initially, stretch ≤100 ms | Includes local open, seek if needed, decoder and output. |
| Already buffered notification resume | ≤100 ms | Measured from delivered system command. Report physical button-to-output separately. |
| Scheduled transition between compatible gapless fixtures | ≤20 ms added gap | Measure missing or repeated samples. Crossfade and intentional silence have separate tests. |
| Valid stream handle, no playable bytes | ≤400 ms | Reference network, including actual first media read. |
| Cold online play, including YouTube reported separately | p50 ≤1 s, p95 ≤2.5 s stretch | Empty media and lookup caches, 40 ms round-trip time, 10 Mbps, no loss. Include provider time and initial runtime startup. |
| Local autocomplete / first useful ranked results | ≤50 / ≤100 ms | Input to rendered, actionable rows for a matching local query at 10,000 tracks. |
| First useful fresh catalog batch | ≤500 ms on reference network | Measure previously unseen queries separately. Count misses and abandoned searches. |
| Resident / on-disk suggestion snapshot | 1 frame / ≤100 ms | First selectable rows after navigation. Also time fresh ranking and new-account startup. |

**The 100 ms YouTube goal depends on readiness.** A first-ever request can require network round trips, provider processing, decoding and audio-route startup. No device can guarantee 100 ms for every cold request, especially offline. Preserve the ambition by tracking the proportion of **all** taps that actually make it, including cold taps. A spinner, quality lookup, empty audio buffer, silent placeholder or `play()` promise never counts.

For example, if 98% of prepared plays and 5% of unprepared plays meet 100 ms, getting 95% of all taps under 100 ms requires **96.8% prepared coverage**. Measure that coverage separately for automatic transitions, manual skips, search, suggestions, pasted links and YouTube. An overall number dominated by auto-advance would conceal the exact problem being solved.

## The replacement architecture

The current Android resolver can spend seconds on unrelated providers before starting YouTube. Desktop already races lookups, but it can choose a source before reading playable media. In the new design, search and recommendations supply recording identities and likely next actions to one device scheduler. Only user intent can authorize output.

```mermaid
flowchart TD
  Changes["Library edits and listening outcomes"] --> Index["Local index and taste profile"]
  Input["Query or link"] --> Search["Indexed search"]
  Index --> Search
  Index --> Picks["Ranked suggestion snapshots"]
  Catalog["Permitted provider metadata"] --> Search
  Catalog --> Picks
  Search --> Group["One row per song with its fastest eligible source"]
  Picks --> Group
  Group --> Predict["Visible choices and actual queue order"]
  Predict --> Budget["Budgeted preparation"]
  Budget --> Ready["Prepared source or in-flight read"]
  User["Play, Next or system resume"] --> Owner["Playback owner"]
  Owner --> Ready
  Ready -->|ready or join| Output["Decoder and audio output"]
  Ready -->|miss| Resolve["Resolve requested source now"]
  Resolve --> Validate["Check recording, format and media"]
  Validate --> Output
  Output -->|progress or failure| Owner
  Owner -->|one classified outcome| Changes
```

### Local boundaries

| Responsibility | Android | Desktop and web |
| --- | --- | --- |
| Authoritative transport | Native service owns player, queue, focus, position, retry deadline and notification. WebView sends intents and renders observed state. | One local audio engine per active playback session. Electron owns source reads. The hosted browser uses the existing signed-in loopback bridge for supported streams. |
| Index, ranking and suggestions | Shared TypeScript in a packaged worker, persisted per owner. Native service holds enough queue metadata to play while the worker and UI are absent. | Same ranking code and fixtures in a worker. The browser still searches local data, ranks suggestions and plays eligible local items without a companion. Explain when a requested stream needs the companion. |
| Provider access | Native adapters with fixed endpoints and capability checks. | Local adapters with existing authenticated bridge and origin restrictions. No general-purpose URL proxy. |
| Avren backend | Keep sign-in, library sync, social, remote control and Jam. Local music operations run independently within a valid session. | Same contract. No newly introduced audio relay, cloud ranking service or hosted search dependency. |

Remove automatic music requests to the Avren backend from [unified search](../../apps/web/lib/search-client.ts#L110), [categories, ID and deeper search](../../apps/web/components/studio/browse.tsx#L994), [feed fallback](../../apps/web/components/studio/browse.tsx#L528), [artist and release navigation](../../apps/web/components/studio/collection.tsx#L257), [mixes](../../apps/web/lib/mixes.ts#L119), [refill](../../apps/web/lib/use-player.ts#L1172) and [learning](../../apps/web/lib/use-player.ts#L922). Audit optional segment, count and lyric lookups separately. Provide device equivalents or defer them outside playback according to settings. Preserve intentional account and queue sync. Keep new ranking inputs, impressions and diagnostics on the device.

**Offline behavior.** Use local files, eligible downloads, complete permitted copies, cached metadata and already computed recommendations. Filter to available recordings in offline play surfaces. A new online catalog search still needs provider connectivity. If offline, show the local result set and a precise reason for any unavailable item. Never silently play a substitute.

### One identity model and one command per action

Introduce a device core under `apps/web/lib/music/` and a versioned transport for Android. Share fixtures and expected transitions with native code. Keep four separate identities.

| Key | Invariant |
| --- | --- |
| Library track ID | Preserve existing queue, like, playlist, transfer and `file:` IDs. Never reinterpret a synthetic 11-character ID as a YouTube video. |
| Provider reference | Store provider, entity kind and raw ID. Resolve both historic synthetic ID algorithms to aliases when provenance is available. Persist the mapping locally since [portable state](../../apps/web/lib/use-player.ts#L64) can lose hints. |
| Recording and edition | Prefer a verified recording identifier with matching edition. Otherwise compare ordered title, primary artists, edition tags, language and duration. Keep live, clean, explicit, remaster, remix, cover, sped-up and studio versions separate. If uncertain, keep candidates separate. |
| Media representation | Bind a read to one resource, format, quality, codec, validator, known length and generation. Two copies of the same song can be different byte streams. |

Every intent carries owner, session epoch, command ID, queue revision, action, recording, optional exact provider reference, quality, position in milliseconds, cause and monotonic deadline. Convert today's seconds only at the boundary. The player serializes commands and deduplicates retries. A newer pause, seek, selection or ownership change invalidates incompatible work. Check the epoch again before publishing, writing storage or starting output.

Use [play order, trail and upcoming tracks](../../apps/web/lib/playback.ts#L45) as the reference for shuffle, Previous, redo, repeat, loop and sleep. Replay the same command traces on both engines. Jam guests follow the host. A controller of a remote device never starts a second local player. While a Jam is active, deliver authorized sync messages to the playback owner even if the view detaches. Until native sync reaches parity, keep the entire Jam on the existing engine. On loss of the session, pause the guest and require a fresh ownership check. Model accepted, preparing, ready, advancing, paused, interrupted, ended and failed separately. Only the engine reports actual progress.

### One song, one result

**Show the fastest eligible copy in one stable row.** Apply this rule to search, autocomplete, Search deeper, Home, Discover, mixes, radio and automatically generated queues. Preserve intentional repeats in user-created playlists and manual queues.

1. **Group copies before ranking or pagination.** Map local files, downloads, cached results and incoming provider IDs to the verified recording and edition. Keep the source list internal. A later match updates the existing row in place, even across pages. Count one result, one recommendation slot and one listening history entry per play. Backfill freed slots with distinct songs.
2. **Pick the fastest eligible source on the device.** Filter by requested edition, quality, permissions, connectivity and supported formats. Estimate remaining time to audible output from prepared state, buffered bytes, in-flight progress, recent startup times on this network and decoder cost. Penalize repeated stalls and failures. Use readiness as the initial estimate when history is sparse. Keep the existing winner on a tie. No extra media probes are required to draw the list.
3. **Update the source without moving the song.** Show only the winning source where a provider label is used. Recheck at tap time. If a faster verified copy becomes ready, use it. If the winner fails before sound starts, fall back within the same row and deadline. Keep the like, artwork, queue position and playback command intact. Once audio starts, avoid switching just because another source became faster.
4. **Respect exact requests.** For a general search, put confirmed alternate editions of the same song under **Other versions**. Keep their playback identities separate. A query for a remix selects that remix. A pasted provider link or explicit provider choice pins the requested source. Never replace it with another upload for speed. Different artists sharing a title alone do not establish a match.

**Example** — JioSaavn returns metadata first. A verified local download appears next and can start sooner. The original row now shows the download. A later YouTube copy adds zero rows. If JioSaavn is already prepared and faster on the next visit, it can win the same row.

### YouTube starts at the tap

Each adapter declares whether search, visible playback, background playback, preparation, temporary storage and offline copies are permitted for this session. Enforce these independently, before issuing requests. A search result alone grants no media capabilities.

- For a pasted YouTube link or a user-selected YouTube item, parse the provider ID locally and dispatch its supported player **at time zero**. Start the permitted player setup on selection intent when possible. Reuse a valid session, connection and permitted prepared item. Never wait for JioSaavn, Audius, Piped, album art, lyrics, a fresh search or a full cache scan. Never replace the requested video with a different recording.
- For a provider-neutral song, dispatch the [fastest eligible copy](#one-song-one-result) immediately. Keep verified JioSaavn direct hints eligible. Showing a provider label on an automatically grouped row does not pin that provider.
- Keep explicit YouTube, catalog-neutral plays and external handoffs as separate telemetry groups. The [YouTube API Services policies](https://developers.google.com/youtube/terms/developer-policies) restrict caching, separation of audio and background players. For standard access use supported visible playback or open the exact item in the provider app. Both current shells block embedded frames. Use the handoff until a supported player surface is available. An external launch is **never** a measured fast audio start. Enable deeper integration only with the relevant provider permissions. Verify each provider capability independently of the current implementation.

## Getting to the first audible sample

**Start before the tap only when useful.** Predict the next action from the actual queue and recent navigation on this device. Start with deterministic rules. Measure predictiveness before adding a learned policy. Rank possible work by estimated probability of a tap times milliseconds saved per byte. Strong signals include the next item near a transition, a highlighted keyboard selection, or a sustained focus on one result. A scrolling screen is a weak signal. Touch-down may promote a permitted open. It cannot commit a play, a listen or a download.

1. Keep a small memory directory of eligible local copies, active reads and fresh handles. Consult it synchronously. Populate it from durable storage at session start. On a miss, check disk concurrently with permitted resolution. A known local-only item never goes online. Refresh short-lived handles just in time and invalidate them on account, permission or quality change.
2. Maintain **one** high-confidence spare. Give the actual next queue item priority near the end. Prepare only metadata for later items. Convert roughly two seconds of estimated bitrate into an initial byte budget. At 320 kbps this is about 80 kB plus container initialization. Cap initial speculation at 256 KiB per candidate, including any necessary tail read. Parse initialization and timestamp boundaries. A prefix alone is never a standalone audio file or a download.
3. Reuse the same source through preparation, playback and any permitted save. Track per-span progress and subscribers. A tap upgrades the existing job before releasing its speculative subscriber. Closing one view cancels only its subscription. Abort the underlying operation when the last subscriber leaves. Reuse a pending deck instead of resetting it. Protect foreground work from queue eviction.
4. On Android evaluate [Media3 preloading](https://developer.android.com/media/media3/exoplayer/preloading-media/preloadmanager/manage-play) with player and preload manager from the same builder, handing the prepared media source to the player. Use a single [cache and data source](https://developer.android.com/media/media3/exoplayer/network-stacks) for eligible spans. On desktop serve the same spans via the local bridge. On web retain a prepared media element or a supported segmented stream. If a platform cannot reuse bytes safely, reuse the handle and measure the lower readiness tier.
5. Promote a source to **prepared** only when the correct format and starting samples are ready for a warm decoder/output path. Record loaded ranges, decoder status and output route separately. If the decoder cannot be prepared on that device, count it as buffered. Do not hold audio focus or play silence while idle.

An illustrative **100 ms** engineering budget assigns 8 ms to dispatch, 7 ms to acquiring the prepared source, 25 ms to decoding or switching, 45 ms to the warm output path and 15 ms to variance. Trace the actual critical path. Reallocate after measuring low-end devices. A Bluetooth route change, cold device or focus denial stays visible in overall success rates.

### When a tap misses

| Time from intent | Action |
| --- | --- |
| 0 ms | Join the in-flight read or start the primary immediately. Start timing source lookup, first byte, validated media, decoder and output separately. Artwork, analytics, queue extension and cache writes never gate this path. |
| 75–180 ms, tuned per adapter | If a neutral request is still waiting, start at most one matching alternative. Start it immediately on definite failure. No speculative alternative for a pinned provider. Use the measured latency distribution and cost to tune the delay. |
| First valid media | Check status, range, content, format and decoder support. A fast metadata response cannot win. Stop unused network reads. Keep at most a short-lived fallback handle in case decoder startup fails. |
| 1 s | Show the real waiting reason and provide cancel or retry. If a handle expired, refresh it once within the same deadline. Never pause a healthy playing deck to conduct a speculative test. |
| 6 s initial interactive deadline | End the pending start with a typed reason and an explicit retry. Never stack whole-file rescue and watchdog timeouts. Under a poor connection allow an explicit longer wait. A deliberate selection stays selected. Automatic radio can skip at most two distinct failed items within a bounded recovery window, never loop on repeat-one. |

Start with a five-second recovery window for automatic skips and a separate five-second stall deadline after playback starts. Retry a verified span or reopen at the last confirmed media timestamp. Respect a newer pause. Count only real network or decoder failures against that route. Start with a 30 s cooldown after three consecutive transient errors and a single recovery probe. Reset on connectivity change or success. Offline, cancellation, entitlement, bad editions and a dead host are different outcomes.

**Starting resource limits.** At most two foreground opens and one speculative reader. Suspend lookahead when buffered audio drops below four seconds, and resume above eight or when the current track is complete. Cancel speculation on memory pressure, battery saver, thermal stress, private mode, data saver, metered service by default or disabled preload. Cap speculative transfers at 2 MiB per ten minutes and evict unpinned spans by recent use within 128 MiB or the user's smaller cap. Never evict downloads to meet it. If time-to-audio improves at the cost of stalls, excess data or battery, lower the budget.

## Notification resume

**Immediate containment.** In [PlaybackService](../../packaging/android/PlaybackService.java#L100), [android-session](../../apps/web/lib/android-session.ts#L13), [use-player](../../apps/web/lib/use-player.ts#L1056) and [local-audio](../../apps/web/lib/local-audio.ts#L550), add a command receipt and a separate progress confirmation. Send an explicit Play or Pause, deduplicate media keys and retry one lost receipt after 250 ms with the same ID. Never repeat a toggle. A native timer checks for actual advancement independently of the JavaScript event loop. On a stuck but live player, attempt one reopen at the saved position. On a dead host, clear the false playing state and show a recoverable error. This patch still depends on the renderer.

**Permanent fix.** Move the engine, queue, source reader, media session and notification into one Android service. A fresh service must handle a valid Play without constructing an Activity, WebView or React tree.

1. [The APK build](../../packaging/android/build.sh#L15) directly uses aapt2, javac and D8. Add a pinned Gradle Android module and wrapper behind the existing build entry point for AndroidX, Media3 and instrumentation. Preserve package, minimum SDK 26, target compatibility, static assets including `_next`, origin configuration, required ABIs, signing and upgrade paths. Prove a signed install-over-upgrade before changing the player.
2. Change [the service declaration](../../packaging/android/AndroidManifest.xml#L7) to a Media3 `MediaLibraryService` with `MediaLibrarySession`, ExoPlayer and the media playback foreground service type. Implement the [library root, permitted children and controller checks](https://developer.android.com/media/media3/session/serve-content). Expose only the minimal authorized controls and opaque media IDs. Configure exactly one focus handler. For target 35, [Android requires a top app or foreground service to request audio focus](https://developer.android.com/media/optimize/audio-focus). Handle denial, ducking, calls, unplug and route loss explicitly. Resume after transient focus gain only if no later user pause superseded it.
3. Save an atomic, versioned checkpoint on pause, seek, queue edits, track changes and every five seconds of progress. Include owner, current ID, queue and order, trail, position, speed, repeat, origin and local display metadata. Do not save signed URLs, WebView blob addresses or private sessions. Stop, logout, transfer of ownership or an expired sleep timer must invalidate resumption. Revalidate session and local playback rights after process restart. Never restore a guest Jam as an independent player.
4. Register `MediaButtonReceiver` and implement `onPlaybackResumption` together. Return only locally available metadata for `isForPlayback=false`. For a real Play restore the queue, settings, index and timestamp, then open the valid source. [Android's resumption guide](https://developer.android.com/media/media3/session/background-playback) explains why the library service is needed for the system resumption card and why a paused foreground service can disappear after ten minutes. Availability of a system card varies. Never force playback after a user stop, force-stop or reboot.
5. Change [PlayerHost](../../packaging/android/PlayerHost.java#L68) into a controller. Use a feature-checked [WebViewCompat message listener](https://developer.android.com/reference/androidx/webkit/WebViewCompat) restricted to the exact origin, packaged main frame, fresh session nonce and allowlisted typed messages. The packaged document shares the API origin, so origin alone is insufficient. Reject stale epochs, malformed payloads, arbitrary paths and URLs. Synchronize from the service on every reattach. If unavailable, select the legacy engine **before** starting a session.
6. Native playback needs access to [imported files](../../apps/web/lib/local-audio.ts#L1121) and [saved copies](../../apps/web/lib/audio-cache.ts#L83). Migrate eligible IndexedDB data in bounded chunks to app-private storage, verify length and checksum, then commit an owner-scoped mapping atomically. Support persisted file access for new imports. Test interrupted migration, revoked access and full disk. Keep the original readable until rollback is verified. Never require simultaneous playback engines.

## Audio integrity

Run three investigations against the **same known samples**. The [overload and range probes](audit.md#playback-findings) justify fixes now. The phone's crackle still needs isolation.

| Suspect | Isolation test | Engineering action |
| --- | --- | --- |
| Gain or discontinuity | Compare dry playback, routed flat playback, positive preamp, EQ, normalization, echo and two correlated decks. Repeat during volume, seek, gapless and fade cancellation. | Calculate headroom for the combined chain and mix. Smooth gain changes over 5–10 ms on both decks. Finish transitions without snapping gain. Test a final oversampled −1 dBTP ceiling on processed mixes, accounting for its latency. Preserve a clean bypass for dry and lossless playback. |
| Underrun or route switch | Play a verified local copy, then the identical fixture through a throttled connection. Add scrolling, ranking, CPU pressure, packet loss and a Bluetooth change one at a time. | Capture buffer depth, route, sample rate, decoder errors and [Media3 underruns](https://developer.android.com/reference/androidx/media3/exoplayer/analytics/AnalyticsListener). Stop lookahead first. Increase steady-state buffering separately from startup. Keep storage, allocation, logging and ranking off the audio callback. |
| Incorrect stream continuation | Inject ignored ranges, wrong offsets, truncated bodies, changed validators, expired handles, unexpected HTML, 416 and a provider switch mid-seek. Compare reconstructed bytes and decoded samples to the original. | Apply the same validator on Android and desktop. Pin resource identity across **all** decoder requests. Validate status, range bounds, total length and actual body size. Never append a 200 response at a nonzero offset. |

Follow [RFC 9110 on combining partial content](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.7.3). Combine independent spans only with a matching strong validator for the same representation. Otherwise discard incompatible partial data, reopen cleanly, seek by media time and ramp back in. A failed recovery must be observable. Never join unrelated bytes or silently downgrade an explicit FLAC request.

Test mono and stereo at 44.1 and 48 kHz with generated impulses, clean sweeps, sustained tones, silence and boundary markers encoded as PCM, AAC, MP3, Opus and FLAC where supported. Compare the dry path against each codec's own reference decode. Check for unexplained clicks, repeated or missing frames, over-ceiling processed output and underruns. Verify on speaker, wired and Bluetooth routes. Store counters only during normal use. Use acoustic capture solely on dedicated lab fixtures.

## Search

**Serve a useful local answer on every keystroke.** Replace the [full library scan and independent UI timers](../../apps/web/components/studio/browse.tsx#L924) with one search coordinator. It owns typeahead, results, categories and Search deeper. Each response carries a query generation, entity type, provenance, availability and completion status.

### The first 100 ms

| Budget | Work on a 10,000-track reference library |
| --- | --- |
| 0–8 ms | Capture input, invalidate previous actions and parse exact IDs, links, playlist references and category intent. Respect IME composition. Pass an incremental query to the resident worker. |
| 8–30 ms | Read the ordered prefix index, exact aliases and recent successful selections. Publish up to six autocomplete options. Skip broad fuzziness for one character. |
| 30–65 ms | Intersect token postings. Use character trigrams to retrieve typo candidates, limit expensive edit-distance checks to the best 100 and rank the top rows per category. |
| 65–100 ms | Present selectable rows with stable keys. Load covers independently. Protect a focused or pressed row from reordering. On a new query invalidate its tap target immediately. |

Build a versioned, owner-specific index of local files, downloads, likes, playlists, history when enabled, artist credits, releases and permitted cached catalog records. Persist compact postings in IndexedDB and load common prefixes first. Apply library deltas rather than rebuilding on a keypress. Build the next version off-thread and swap atomically. On a cold launch, use the last valid prefix snapshot during hydration. Keep input responsive even at 50,000 tracks. Measure index size, memory and first query after process death.

[Android](../../packaging/android/PlayerHost.java#L67) and [Electron](../../packaging/desktop/main.cjs#L44) currently block workers. Ship a versioned static worker asset in all exports, allow only the required packaged source, intercept that exact path locally, and test its MIME type and offline update. Keep broad network, blob-worker and eval permissions disabled. Use a native executor or small time-sliced local batches if startup fails.

**Rank for intent.** Preserve Unicode marks, original word order and edition text in primary keys. Index folded Latin, alternate spacing, provider aliases and curated or learned transliterations as additional recall keys. Include English, Hindi, Punjabi, Tamil and mixed-script fixtures. Test `दिन` and `दीन` separately. Prioritize exact link, then explicit title + artist + version, then ordered prefix and field-weighted lexical matches. Apply typo, transliteration and popularity signals later. Personal history may break close ties. It cannot override the requested edition. Keep songs, artists, albums, singles/EPs, playlists and podcasts distinct.

**Enrich in parallel.** Only coalesce network requests during fast typing. Run explicit submit, ID lookup and Search deeper immediately. Give each provider an independent operation and stream valid entity batches as they arrive. Start with two active catalog calls, lower the count on constrained devices and give current playback first access to bandwidth. Query a supported YouTube catalog on explicit request and on a low-confidence or missing match when enabled. Merge into the [same song row](#one-song-one-result) and count only newly visible songs. A slow cover, missing artist or failed provider cannot suppress a good song or album.

**Protect freshness.** Key shared work by owner, ordered query, locale, category, provider scope, filters and index version. Let subscribers detach independently. Cache only successful results within provider limits, initially up to five minutes for positives and ten seconds for confirmed empties. Never persist failures. Distinguish no matches, unavailable source, offline and partial results. Clear private in-memory results when leaving private mode. Keep private typing local until an explicit online search. Disclose that an online query reaches its provider.

## Artist profiles and All music

Open one verified profile from search, credits, shared links and followed artists. Merge recordings, albums, EPs and singles from matching catalogs, keeping unrelated namesakes separate. Share the best available song artwork, release covers and portraits across surfaces with image fallbacks. The artist’s **All music** page should include a searchable, deduplicated list across releases, Play all, Shuffle and a way to view alternate editions. Show loading progress, incomplete releases and retry controls. See the [handoff](HANDOFF.md) for remaining verification and catalog limits.

## Suggestions

Autocomplete predicts **a query**. Home, Discover, mixes and radio predict **what this listener wants to play next**. Keep their evaluation and training data separate.

### Redesign the whole recommendation panel

Replace the existing Suggestions header, stacked covers, filter chips and list layout on mobile and desktop. Give the selected mix its own cover and vinyl artwork, a short explanation of the picks, and visible play, pause, refresh and sharing controls. Put mix navigation above the artwork. Offer separate controls for artist mixes, mood, genre and editing favorite artists. Keep the first playable songs close to the controls.

Use the same grouped recordings as search. Keep the playing queue stable when browsing another mix. Show what is playing and let listeners return to their queue. Preserve likes, song options and hide actions. Keep listening preferences per account. Verify cold start, empty results, privacy, offline fallback, keyboard focus, long names, touch targets, small screens, light and dark themes. Test the exported app and installed Android shell separately.

### Make the first frame useful

Read a small pre-ranked snapshot per owner, surface, daypart, language, novelty setting and profile revision. Keep the first screen resident. Refresh after meaningful listening events, new library items and changed context. Apply current exclusions even to older snapshots. When offline, prefer available recordings. Keep the current row, scroll position and queued order stable. Offer a refresh for material changes.

For a new listener, persist confirmed artist, language and style picks locally. Combine those seeds with the imported library, a diverse starter set from permitted cached metadata and any ready provider results. If there are no playable candidates, show the selector and import action immediately. Measure this empty state separately. Starting a station should use the selected seed or first verified item now, and refill in the background with three playable items remaining. Never wait for the full mix.

### Learn from what actually happened

- Record one terminal outcome per play instance. Track actual listening time and distinct media intervals so that seeking to the end, pausing or looping cannot inflate completion. Distinguish natural end, deliberate early skip, playback failure, abandonment and transfer. Pause and temporary focus loss are nonterminal. A replay opens a new play instance. Saves, likes and hides are independent explicit actions. No duplicate credit on retry or session reattachment.
- Maintain a short-term session profile with a starting half-life of five meaningful plays, and a longer-term profile with a 30-day half-life. Retain explicit preferences until changed. Learn artist, language, edition and style affinity plus local track-to-track transitions. Downweight passive autoplay. Shrink sparse transition counts toward artist and style preferences. A single unusual session should not overwrite months of taste.
- Keep history-disabled and private sessions out of training, background enrichment and durable snapshots. Give listeners controls to undo, hide all verified versions of a recording, mute an artist, adjust discovery and reset local learning. Display a reason tied to actual evidence, such as a playlist, an artist pick or a recent replay.

### Retrieve broadly and rank a bounded set

1. Form independent candidate lists from current-session neighbors, the listener's long-term favorites, co-occurring playlist tracks, related artists, verified provider recommendations, new releases and less familiar artists. Resolve seed IDs by edition-aware identity. Drop a mismatched seed. A valid artist can supply an artist station instead.
2. Apply [one song, one result](#one-song-one-result) before shortlist limits and diversity scoring. Extra provider copies give a song no ranking bonus. Remove hidden, muted, unavailable, disallowed and already queued recordings across aliases before scoring and again before presentation or automatic playback. Preserve deliberate manual selections according to the user's filters. Keep temporary transport failure separate from musical dislike.
3. Start with the existing [reciprocal rank fusion and diversity functions](../../apps/web/lib/taste-brain.ts#L125). Compare a stratified 120-candidate shortlist with the full pool. Reserve slots per source before filling by relevance. Precompute artist sets. Incrementally update each remaining candidate's maximum similarity after each selection. This avoids repeating the expensive artist work found in the [CPU probe](audit.md#measured-costs).
4. Rank for predicted meaningful listening and saves, penalize fatigue and immediate skips, then diversify by artist, style, era and language. Start with at most two appearances per primary artist in the first ten when enough alternatives exist. Use a higher exploration share in Discovery than Replay. Relax soft diversity rules before showing an empty feed. Never relax a hide or a safety filter.
5. Compare a transparent weighted baseline against an on-device contextual bandit that chooses among these candidate lists. Reserve at most one low-risk exploration slot per ten Home rows initially. Log actual impressions, selection probabilities and outcomes locally so unseen rows never count as dislikes. Freeze the model when evidence is thin. A small local semantic model for multilingual recall is a later experiment, gated on ranking gains, memory, download size and battery. Neither model may delay the first screen.

## Release gates

### Measure the complete experience

Use an opt-in, bounded on-device trace with a random operation ID, readiness at input, source category, device tier, connection type, output route, stage durations, error class, buffer depth and byte counters. Exclude titles, query strings, raw IDs, tokens, signed URLs and audio. No persistent traces during private playback. Use monotonic timestamps, measuring clock offset across the bridge with repeated round trips and reporting uncertainty. Expose a local diagnostic view and a user-initiated redacted export.

Trace input → dispatch → cache or resolve → first byte → validated samples → decoder → advancing output. Mark focus requests, pauses, retries and abandoned intents. [Player advancement callbacks](https://developer.android.com/reference/androidx/media3/exoplayer/analytics/AnalyticsListener) are a proxy. Calibrate with an external input marker and acoustic or wired measurement of a known non-silent generated fixture. Measure scheduled silence separately. For catalog tests use authorized playback and observable onset only. Label unobservable starts as unknown and include them in the total count. Publish a percentage of all attempts meeting the target alongside successful latency percentiles. Show failures, cancellations and exclusions explicitly.

| Area | Minimum evidence before rollout |
| --- | --- |
| Playback | Repeat each primary scenario at least 200 times per reference device, with at least 1,000 observations before using p99 as a gate. Include cold process, fresh query, warm handle, buffered, prepared, complete local file and expired source. Hit the [targets](#proposed-performance-targets) for the released tiers. No more than 5% regression in p95 on existing fast paths including JioSaavn. No wrong edition or double playback in fixtures. |
| Reliability | On a healthy reference network target ≥99.5% eligible start success, <0.1% playback time rebuffering and zero unexplained sample discontinuities on clean local fixtures. Repeat at 150 ms RTT, 1 Mbps, 2% loss, airplane mode, network switch and reconnect. Show degraded results separately. No indefinite buffering, splicing, duplicate overlapping reads or stale playback after cancellation. |
| Notification | Test delivered commands on API 26, 31, 33, 35 and a current supported version, with physical low-end and midrange phones and two vendor power policies. Pause for 5 s, 59/61 s, 9/11 min, 19/21 min and 59/61 min. Include lock, Doze, Bluetooth, calls, noisy output, app swipe, renderer death, service reclaim, reboot, force-stop, sleep, logout and transfer. In 1,000 eligible resume cycles require zero silent false successes and ≥99.5% recovery without opening the UI. Target ±250 ms of the paused position and p95 ≤1 s for a restored local file. Report missing system controls separately. Unauthorized resumes must be zero. |
| Search and feed | Time first useful local hit, first fresh hit, stable top five and first actionable feed on 500, 2,000, 10,000 and 50,000 tracks. Gate at 10,000. Aim for ≤50 ms p95 fresh local reranking at that size. No clickable stale query, muted alias or cross-owner leak. Test valid empty libraries and all providers down. |
| Duplicate copies | Inject a download, JioSaavn and YouTube for the same recording in every arrival order, including across pages and Search deeper. Require one visible row at every update, one automatic queue entry and one play event. Make each source fastest in turn. Verify the displayed source and playback agree, including after a failed start. Test a faster wrong edition, a pinned link and an unrelated song with the same title. Require zero incorrect merges or substitutions. |
| Resources and privacy | Compare identical 60-minute sessions with lookahead disabled and enabled. Start with ≤5% relative extra energy, ≤10% additional media bytes, ≤32 MiB extra resident memory on the low-end reference phone, and zero speculative network bytes in restricted modes. Measure unused bytes after eviction. Prove core local operations with the Avren backend blocked and a valid local session. Audit outbound requests, storage and sign-out cleanup. |

### Prove quality against actual alternatives

1. **Search.** Freeze at least 500 judged intents spanning exact title and artist, mixed scripts, transliteration, typos, short prefixes, ambiguous names, alternate editions, albums, unavailable songs and YouTube-only long-tail items. Use separate tuning and test sets. Score correct first result, reciprocal rank, graded relevance at ten (nDCG@10), zero results, wrong editions and time to first useful hit. Target ≥98% top-one on unambiguous exact matches present in the catalog and ≥10% relative nDCG@10 gain over v1.0.3. Report retrieval coverage separately from ordering on a shared candidate set.
2. **Suggestions.** Replay consented histories in chronological order with future listens hidden from training. Compare last-session, existing ranker, bounded shortlist and learned ranker. Measure recall at 20, artist diversity, previously unheard artists, repetition, deliberate early skips, saves per 100 impressions and subsequent meaningful plays. Allow at most one percentage point of recall loss from shortlist optimization. In a randomized live crossover aim for 10% more saves and 10% fewer early skips relative to baseline without reducing discovery. Count stalls separately.
3. **Competitive proof.** With consenting listeners and permitted clients, compare actual YouTube search and Spotify recommendations in randomized, blinded choice tasks where possible. Match locale, device, plan, listening-history maturity, time of day and catalog availability. Include an unrestricted everyday task alongside the shared-catalog benchmark. For speed, randomize app order and compare cold and warm scenarios independently. Predefine the primary metric and sample size from pilot variance. Require the lower 95% confidence bound on paired preference to exceed 50%, with uncertainty clustered by listener, and show latency differences with confidence intervals. Publish ties, missing items and subgroup regressions. Claim an advantage only for the tested cohort and task.

## Implementation order

Each row is a separately reviewable deliverable. P0 findings block the affected feature. P1 findings block replacement of the corresponding path. Steps 3–5 can proceed in parallel after the common contracts in step 2. Keep the existing engine shippable until the replacement passes on physical phones.

| Step | Changes | Exit condition |
| --- | --- | --- |
| 0 · Baseline | Turn the [offline probes](experiments.md) into assertions. Add local timing markers to `use-player`, `local-audio`, `DeviceAudio`, `PlayerHost` and the desktop resolver. Record real phone baselines before tuning. | Every reproduced bug has a failing fixture. Cold YouTube, JioSaavn, local files, search and notification resume each have a trace. |
| 1 · First fixes | Split playback failure from completion, make Play acknowledgements truthful, clamp unsafe gain transitions and validate range reads. In `device-search`, `search-client` and `browse` publish partials, fix cancellation, remove poisoned empty caches and route Search deeper correctly. Recheck all mutes and private writes. | All applicable [P0 cases](audit.md) pass before releasing the corresponding fix. Keep hardware hypotheses open until isolated. |
| 2 · Contracts | Introduce versioned identities, a shared song grouping and source selection function, per-owner storage, privacy epochs, provider capabilities, playback commands, outcome reducer and shared queue fixtures. Read legacy IDs without rewriting libraries. | Old queues, downloads and playlists survive upgrades and rollback. Search, recommendations and playback agree on [one song and its preferred source](#one-song-one-result). |
| 3 · Android ownership | Build the Gradle module and new service with local fixtures first. Test lost commands, kill and restore, native import migration, lock-screen controls, focus, DSP, sleep, Jam and remote-device ownership. | One audible engine. No UI required for eligible resumption. No missing files, forced downgrade or lost state on upgrade. |
| 4 · Playback scheduler | Implement device adapters, explicit source dispatch, one deadline, shared reads, range validation, cancellation and a prepared spare. Prove reuse on desktop and Android, then enable prediction. | Pass the playback, integrity and resource gates. Report actual 100 ms coverage by source and tap type. |
| 5 · Search | Ship the worker and incremental index, progressive batches, deep lookup, multilingual ranking and typeahead. Run alternative rankings silently against already available data. | Pass latency and relevance gates with one provider slow, absent or returning partial data. No duplicate provider traffic from comparisons. |
| 6 · Personalization | Use steps 2 and 5 to generate local snapshots and bounded recommendations. Start with deterministic weights. Add exploration only after outcome validation. | Correct exclusions and cold start. Measurable quality lift before switching the default ranker. |
| 7 · Integration | Exercise all combinations on physical Android, packaged Electron and exported web. Compare with v1.0.3 on the same devices. | Independent rollout switches, tested rollback, documented remaining misses and reproducible benchmark results. |

**Test suite changes.** Keep `npm test`, type checks, static build, [browser](../../scripts/check-player.cjs), [packaged desktop](../../scripts/check-desktop.cjs), [Android shell](../../scripts/check-android.cjs) and [Java reconnect](../../scripts/CheckAudioBody.java) checks. Preserve the current full-copy assertion for legacy mode. For the new mode replace [the four-file expectation](../../scripts/check-android.cjs#L173) with active playback, readiness, overlap reuse and transfer-budget assertions. Explicit downloads still need full offline tests. Add Android service instrumentation and real device playback to release qualification. The browser shell cannot exercise Android process death.

**Rollout and reversal.** Separate switches for service ownership, scheduler, speculative reads, worker search, feed snapshots and learned ranking. Run comparison code only on existing local inputs. Progress from internal devices through 1%, 10%, 50% and full availability as each cohort clears the gates. Immediately disable an affected path on wrong playback, privacy leakage, corrupted storage or false notification success. Reduce speculation first on battery or underrun regression. Switch engines only at a paused, checkpointed boundary and release the old session before attaching the next. Preserve pins, legacy IDs and verified local copies. Fall back to the last working local path without activating hosted search or cloud ranking.
