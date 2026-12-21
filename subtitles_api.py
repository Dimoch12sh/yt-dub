import os
import json
import re
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from youtube_transcript_api import YouTubeTranscriptApi

HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8788"))

class Handler(BaseHTTPRequestHandler):
    server_version = "YTDubSubtitles/1.0"

    def _send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send_json(200, {"status": "ok"})

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/health":
            self._send_json(200, {"status": "ok"})
            return
        if parsed.path != "/transcript":
            self._send_json(404, {"error": "Not found"})
            return

        query = urllib.parse.parse_qs(parsed.query)
        video_id = (query.get("v") or [""])[0].strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
            self._send_json(400, {"error": "Invalid or missing YouTube video id"})
            return

        raw_langs = (query.get("langs") or ["uk,ru,en"])[0]
        languages = [lang.strip() for lang in raw_langs.split(",") if lang.strip()][:8]
        if not languages:
            languages = ["uk", "ru", "en"]

        try:
            api = YouTubeTranscriptApi()
            transcript_list = api.list(video_id)
            try:
                transcript = transcript_list.find_transcript(languages)
            except Exception:
                transcript = next(iter(transcript_list), None)
            if transcript is None:
                self._send_json(404, {"error": "No transcripts found for this video"})
                return

            fetched = transcript.fetch()
            entries = fetched.to_raw_data()
            self._send_json(200, {
                "video_id": video_id,
                "language": transcript.language,
                "language_code": transcript.language_code,
                "is_generated": transcript.is_generated,
                "transcript": entries
            })
        except Exception as exc:
            self.log_error("Transcript fetch failed for %s: %s", video_id, exc)
            self._send_json(502, {"error": "Unable to fetch transcript", "detail": str(exc)})

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args), flush=True)

if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Subtitles API listening on {HOST}:{PORT}", flush=True)
    server.serve_forever()
