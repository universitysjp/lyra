# Third-party notices

## Lyra Desktop

The desktop application lives in this repository. Its own source is covered by the repository's
root license, **except** where the combined distribution includes the GPL-3.0 dependency below.

## `ytmusic-api`

- Package: `ytmusic-api` 6.x
- License: **GPL-3.0**
- Use: YouTube Music search, metadata and lyrics in the Electron main process.

Because this package is GPL-3.0, distributing the Lyra Desktop application with it makes the
combined desktop application subject to GPL-3.0. The corresponding source is this repository. Keep
the source available and preserve the license notices when distributing binaries.

## `yt-dlp`

- License: **Unlicense**
- Use: resolving YouTube Music audio URLs on the user's device.

The desktop app brings it in through `youtube-dl-exec` so the binary ships with the app.

## `youtube-dl-exec`

- License: MIT
- Use: process wrapper that provides the `yt-dlp` binary.

## Other dependencies

- Electron — MIT
- React / React Router — MIT
- Vite+ — MIT
