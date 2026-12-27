# Avren 1.0.2 third-party software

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

## QuickJS

The Android runtime includes [QuickJS](https://bellard.org/quickjs/) from
the same youtubedl-android dependency. Its [MIT license](https://github.com/bellard/quickjs/blob/master/LICENSE) follows.

Copyright (c) 2017-2021 Fabrice Bellard

Copyright (c) 2017-2021 Charlie Gordon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
