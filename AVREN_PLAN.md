# Avren product plan and handoff

Use this document to continue the work in this repository. The original requests are preserved below. Start with the open checkboxes, review the working tree and read `MUSIC.md` for provider and packaging details. Test with disposable accounts and a separate Avren data directory. Preserve personal Home, recommendations in Suggestions, offline use, and the same design across browser, APK, AppImage and Windows.

## Delivery and verification

A checked item means it was implemented and checked. A retained feature still needs regression coverage when its UI changes. Each numbered item describes a user-visible outcome.

### Core music and social features from the first request

- [ ] Keep the Avren brand consistent in the app, installables and launcher.
- [ ] Search by username, request and accept friendship, show friends only in chat, and restrict messaging to friends.
- [ ] Start a Jam, invite friends, join and leave, and keep a synchronized shared queue.
- [ ] Share songs, playlists, albums, artists, queues and mixes with friends and by external link.
- [ ] Set streaming quality and download quality independently. Offer FLAC when a genuine lossless source exists.
- [ ] Download for offline use, manage on-device files and reuse cached frequently played audio.
- [ ] Keep fast startup, upgrade available audio and prepare the next song. Verify pause and seek during buffering.
- [ ] Interpolate the playhead on a second device between updates and test transfer and pause.
- [ ] Bundle the UI locally for APK, AppImage and EXE, with online account sync. Verify startup without the website.

### Navigation, identity and motion

1. [ ] Add in-app back and forward arrows. Disable them at history boundaries.
2. [ ] Restore search text, category and scroll when returning to a result list.
3. [ ] Give Search a prominent desktop entry and visible shortcut. Support clearing the query.
4. [ ] Keep account and settings accessible on phones.
5. [ ] Give Jam a direct entry and show when a session or invite is active.
6. [ ] Group library destinations in the rail. Keep pinned playlists visible and separate albums from playlists.
7. [ ] Allow direct creation and import from the playlist group.
8. [ ] Give Home original art, clear starting actions for new users and a useful personal view for returning users.
9. [ ] Keep the red Avren identity and use animated playback feedback, page transitions, artwork interactions and readable focus states.
10. [ ] Respect reduced motion and in-app motion preferences on all new effects.
11. [ ] Check theme contrast, narrow screens, touch controls and long names.
12. [ ] Keep notices visible within open dialogs and dismissible controls reachable.

### Artists, discovery and library

13. [ ] Give Followed artists its own address and direct entries from Home, Library and desktop navigation.
14. [ ] Persist artist identifiers and artwork through reload, account sync and backup.
15. [ ] Recover older name-only follows from library metadata or open an artist search.
16. [ ] Follow and unfollow from search results, profiles and song options.
17. [ ] Filter and sort followed artists. Make follow state clear and link back to the collection.
18. [ ] Make artist and album credits navigable from track lists.
19. [ ] Provide useful empty states for artists, saved albums, history, playlists and search.
20. [ ] Make search categories discoverable before entering text.
21. [ ] Give saved albums a dedicated collection with its own filter.
22. [ ] Surface library counts and quick links for albums, liked songs, artists and downloads.
23. [ ] Keep recently played artwork, quick playback and a path to all history.
24. [ ] Ensure previews use the full list for playback.

### Playlist details and long lists

25. [ ] Remove every user-facing 100-song page selector. Scroll continuously in playlists, history, likes, downloads, shared music and queue.
26. [ ] Keep rendering responsive with thousands of songs. Verify first and last rows, resize, scrolling, keyboard and touch.
27. [ ] Search, sort, select all, reorder and play using full-list indices.
28. [ ] Remove the import preview cutoff. Preserve review, unmatched retries and refresh safety.
29. [ ] Remove arbitrary counts on playlists, follows, liked songs, hidden songs, recorded plays and history in both client and server. Keep provider, request safety and device constraints explicit.
30. [ ] Move refresh from Spotify or YouTube to the playlist's ••• menu.
31. [ ] Put downloads, sharing, unmatched songs, edits, queue, duplicate, export and delete in that menu.
32. [ ] Keep the playlist header compact, with clear Play and Shuffle controls.
33. [ ] Add one-song removal from the playlist row and its ••• menu.
34. [ ] Add one-song removal from History and the song menu, including listening records.
35. [ ] Offer Undo and preserve unrelated changes. Keep multi-select available.
36. [ ] Add custom playlist thumbnail upload at creation and edit time.
37. [ ] Allow resetting to automatic artwork. Build a collage where enough covers exist.
38. [ ] Keep custom art through refresh, duplicate, reload, sharing and sync.
39. [ ] Use square music artwork and crop padded video thumbnails on every music surface.
40. [ ] Make the record label a true circle, clip artwork throughout rotation and add a spindle hole.

### Player and final checks

41. [ ] Add one-tap lyrics to the desktop footer and mobile mini player.
42. [ ] Add a keyboard shortcut for lyrics that respects focused inputs.
43. [ ] Make Now Playing and queue controls distinct and accessible.
44. [ ] Make the expanded player usable on mobile with seek, previous, shuffle and repeat.
45. [ ] Keep text legible over artwork and provide visual feedback while playing, paused or buffering.
46. [ ] Check real screenshots at small phone, tablet and desktop widths with empty and populated libraries.
47. [ ] Run type checks, lint, unit and browser coverage. Include regression tests for the reported issues.
48. [ ] Build locally bundled outputs. Record which platforms were tested and which still need a device.

## Original requests, in order

The two screenshot references describe the clipboard images supplied in the conversation.

> See what I want in this project is like we can jam with our friends. Like we can play the same feature like Spotify jam. I want that in my uh, project. Also the brand. Also we can share playlist with the friends. We can share albums with the friend. We can share everything related to music with friends, and not just here. And we shouldn't see every user that is signed in with the project to be able to chat. We just have to add friend first by searching their username, and then we should be able to have the chatting done, and also add friends feature, and make another feature where we can change the streaming quality, like normal, or all the qualities that get available in Apple Music or Spotify downloads, or streaming. Also down make it available to the local download or a cache thing, like every other mm, clone in the GitHub. And also make the loading of the music so fast, like make it like that if I click on the music it should play immediately. Like you can do something like pre-processing, like starting of the music can be in lower quality, then it will be in the higher quality overall, and every load full music, and predict which music can be next, and it should pick that music and load that music before the playing of that music And I have seen this that the UI that the APK version or the app image version or exe version required a uh, overall connection with the mm, that is just a wrapper on the this website. I don't want it. Like use Electron or something that converts this to the app image version or exe version or something with the APK version that should run locally on the computer, and it should have an online connectivity like the login page, which can be if I am logged in with the different devices with the same database or something that you figure out on your own, and those features will work on that. Like just do it something like that. I don't want it to be like that if I am opening the mobile version, it's mobile APK, it's just the wrapper of the online website. I want it to be an app, not just a wrapper. You can see that. Also, we try to catch something like some music that are frequently played so that it does not take memory that take data that much. Also, provide the download feature, like the flag quality or high quality music. We can download it and stream it also. Like just give us the down changes change quality feature like YouTube does, and And I have seen something here. It's like if I play a music on certain device and check it on another session, it just load like it's on 2 second, then it jumps to 4 second, it jumps to 10 second, like that. And I don't want it like that. I want it to be continuous, and it just fetches the data and it just updates it to it. Like it does not stop it on 4 and then just move on. I want it to be seamless. . And just do this first, then I will give you the other tasks.

> improve its ui , this product is not that good looking , it has many ui flaws i can count them for ex if i follow a artist where the fuck is that option to see followed artist etc  there are 40-50 ui flaws like these find them and fix them , make crazy ui , use your utmost creativity crazy animation crazy transitions crazy effect everything give your best shot

> i can give you another issue why we have pages in playlist ? like why limit to 100 everywhere i dont want any  limit

> why refresh from spotify is so big it should be hidden in setting of each playlist like these download feature etc etc  make it like spotify

> why there is no feature of playlist thumbnail and why each cover of music have top and side bars ?[Image #1]

The first screenshot shows a square track tile with black padding at the top and bottom and colored bars at both sides.

> [Image #1] why is there square in disc dont you think middle image should be round?

The second screenshot shows a rotating record with a rectangular, padded image inside its center label.

> bro make ui good that people apriciate not like any other fuckinh slop app

> why is this so hard to reach lyrics ?

> i am coounting flaws see how many flaws are there

> why is there no button for remove songs from playlist or delete song from history?

> bulk ? what about particular song?

> why is there no back and forth button like spotify?

> put all the things and prompt i told in an md file for plan and that will be performed by you and agent after you


> stick to the red theme
