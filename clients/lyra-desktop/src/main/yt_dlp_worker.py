"""Long-lived yt-dlp bridge for the Lyra desktop client.

The Electron main process spawns this once and sends one JSON object per line on stdin:

    {"id": 1, "videoId": "dQw4w9WgXcQ"}

It answers with one JSON object per line:

    {"id": 1, "url": "https://..."}
    {"id": 1, "error": "..."}

Importing yt_dlp once avoids the multi-second Python/process startup that a fresh
CLI invocation pays for every track.
"""

import json
import sys
import time

if len(sys.argv) < 2:
    sys.exit("usage: yt_dlp_worker.py <path-to-yt-dlp-zipapp>")

# The bundled youtube-dl-exec binary is a Python zipapp; putting it on sys.path lets us
# import its yt_dlp package without re-running the interpreter.
sys.path.insert(0, sys.argv[1])

import yt_dlp  # noqa: E402

OPTIONS = {
    "format": "bestaudio/best",
    "quiet": True,
    "no_warnings": True,
    "noplaylist": True,
    "socket_timeout": 10,
    "retries": 1,
    # The Android client is consistently the fastest and needs no JS deciphering.
    "extractor_args": {"youtube": {"player_client": ["android", "web"]}},
}

ydl = yt_dlp.YoutubeDL(OPTIONS)
print(json.dumps({"ready": True}), flush=True)


def pick_url(info):
    """Prefer a direct audio-only URL; otherwise take the first playable format."""
    if info.get("url"):
        return info["url"]

    for item in info.get("requested_formats") or []:
        if item.get("url"):
            return item["url"]

    formats = info.get("formats") or []
    audio_only = [
        item
        for item in formats
        if item.get("url")
        and item.get("acodec") not in (None, "none")
        and item.get("vcodec") in (None, "none")
    ]

    if audio_only:
        return audio_only[-1]["url"]

    for item in formats:
        if item.get("url"):
            return item["url"]

    return None


for raw in sys.stdin:
    raw = raw.strip()
    if not raw:
        continue

    request_id = None

    try:
        request = json.loads(raw)
        request_id = request.get("id")
        video_id = str(request.get("videoId", ""))
        started = time.monotonic()

        info = ydl.extract_info(
            f"https://www.youtube.com/watch?v={video_id}",
            download=False,
        )
        url = pick_url(info)

        if not url:
            raise RuntimeError("no playable URL in the player response")

        print(
            json.dumps(
                {
                    "id": request_id,
                    "url": url,
                    "ms": round((time.monotonic() - started) * 1000),
                }
            ),
            flush=True,
        )
    except Exception as error:  # yt-dlp raises many exception types.
        print(
            json.dumps({"id": request_id, "error": str(error)[:300]}),
            flush=True,
        )
