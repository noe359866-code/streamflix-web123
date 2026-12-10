"""Check anonymous direct playback for the open Blender film Sintel."""
import sys
import time
from urllib.parse import urlsplit

import httpx


def check():
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=25) as api:
        for _ in range(30):
            try:
                if api.get("/openapi.json", timeout=1).is_success:
                    break
            except httpx.RequestError:
                pass
            time.sleep(1)
        else:
            sys.exit("MovieBox API did not start")
        result = api.get("/search", params={"q": "Sintel"})
        print(f"MovieBox search: HTTP {result.status_code}", flush=True)
        result.raise_for_status()
        items = result.json()["data"]["items"]
        subject = next((str(item.get("subjectId") or item.get("id") or "")
                        for item in items if str(item.get("title", "")).strip().casefold() == "sintel"), "")
        if not subject.isascii() or not subject.isdecimal():
            sys.exit("No exact Sintel match with a numeric subject ID")
        result = api.get(f"/stream/{subject}", params={"quality": "720P"})
        print(f"MovieBox stream: HTTP {result.status_code}", flush=True)
        result.raise_for_status()
        stream = result.json()
    url = stream.get("url") or ""
    if stream.get("isTranscoded") or urlsplit(url).scheme != "https":
        sys.exit("No direct HTTPS stream; transcoded or unavailable")
    # Use a fresh client: no API session or signed Cookie is sent.
    with httpx.stream("GET", url, headers={"Range": "bytes=0-4095"}, timeout=20) as media:
        print(f"Direct media without cookies: HTTP {media.status_code}", flush=True)
        if media.status_code not in (200, 206):
            sys.exit("Direct playback unavailable without cookies (redirects not followed)")
        prefix = next(media.iter_bytes(chunk_size=4096), b"")
        if prefix.lstrip().startswith(b"#EXTM3U"):
            print("HLS manifest accessible; segments not verified")
        elif prefix[4:8] == b"ftyp":
            print("MP4 header accessible; full playback not verified")
        else:
            sys.exit("Response did not contain an HLS manifest or MP4 header")


if __name__ == "__main__":
    try:
        check()
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        sys.exit(f"MovieBox smoke failed: {type(exc).__name__}")
