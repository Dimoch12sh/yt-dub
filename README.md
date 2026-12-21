# yt-dub

YT Dub — OpenRouter web app and userscript for voice-over dubbing of YouTube videos.

## ytdub.user.js — userscript (VOT-style, recommended)

Userscript for [Tampermonkey](https://www.tampermonkey.net/) that works directly on `youtube.com`, like the Yandex Browser VOT plugin:

- Adds a **YT Dub** button to the YouTube player.
- One click: fetches auto-subtitles through your proxy → translates them via OpenRouter → synthesizes TTS per line → plays the dub **over the lowered original audio** with translated subtitles on the player.
- Settings (gear icon): OpenRouter API key, subtitles proxy URL, models, voice, target language, ducking volume, auto-dub on video open.
- API key is stored only in your browser's `localStorage`; requests go directly from the page to `https://openrouter.ai/api/v1/`.

### Installation

1. Install Tampermonkey for your browser.
2. Open `ytdub.user.js` and click **Install** (or paste its contents into a new Tampermonkey script).
3. Open a YouTube video, click **⚙**, fill in:
   - your OpenRouter API key;
   - the HTTPS URL of your subtitles proxy (see `subtitles_api.py` below).
4. Click **YT Dub** on the player.

> The proxy must be HTTPS, because youtube.com is an HTTPS page. Quick Tunnel URLs change on every `cloudflared` restart.

## index.html — standalone web app

The original single-file app: open it in a browser, paste a YouTube link, load subtitles manually or through the proxy, translate and dub. No installation needed.

## subtitles_api.py — subtitles proxy

Small HTTP service that fetches YouTube transcripts (avoids browser CORS restrictions):

```bash
pip install youtube_transcript_api
PORT=8788 python subtitles_api.py
# then expose it over HTTPS, e.g.: cloudflared tunnel --url http://127.0.0.1:8788
```

Endpoints:
- `GET /transcript?v=<video_id>&langs=uk,ru,en`
- `GET /health`
