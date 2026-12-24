# Avren 1.0.0 third-party software

The player starts yt-dlp as a separate program. Its unmodified binaries come
from the [2026.12.12 release](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12).
The [source and build scripts](https://github.com/yt-dlp/yt-dlp/tree/2026.12.12)
include instructions for rebuilding them. The Linux and Windows executables
include GPLv3 or later components. The Android package uses the Python zip
application. The accompanying notices include the license texts and sources
of the upstream dependencies.

The APK contains the native Python runtime files from
[youtubedl-android 0.18.1](https://github.com/yausername/youtubedl-android/tree/0.18.1).
See the [runtime build instructions](https://github.com/yausername/youtubedl-android/blob/0.18.1/BUILD_PYTHON.md),
[Termux packages](https://github.com/termux/termux-packages) and
[CPython 3.12.11 source](https://github.com/python/cpython/tree/v3.12.11).
The player uses the runtime separately from the Android user interface.

The desktop packages include [Electron 45.8.2](https://github.com/electron/electron/tree/v45.8.2)
with its Electron and Chromium license files. The player uses Next.js,
React, Inter, Lucide, csv-parse, music-metadata and youtubei.js.

The build creates THIRD_PARTY.txt with these notes and the upstream
licenses. It is included in the APK assets and desktop resources and
available alongside the downloads.
