"""A model server that answers the way the real ones do, and the ways they fail.

Particle's wire handling cannot be checked against a real model: the answer is
different every time, the timing depends on what else the machine is doing, and
a model has to be loaded before any of it happens. What can be checked is that
Particle reads each shape of answer correctly, and these are the shapes:
declared length, chunked, a server-sent-event stream, and an error with a
message in it.
"""
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

TOKENS = ["A ", "particle ", "is ", "small", "."]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/v1/models":
            body = json.dumps({"data": [{"id": "fake-small"}, {"id": "fake-large"}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        asked = json.loads(self.rfile.read(length) or b"{}")

        if asked.get("model") == "no-such-model":
            body = json.dumps({"error": {"message": "that model is not loaded"}}).encode()
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if asked.get("stream"):
            # Chunked server-sent events, one token per frame, with a frame
            # carrying only a role and a comment line in the middle -- both of
            # which a client must step over rather than show.
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            frames = [{"choices": [{"delta": {"role": "assistant"}}]}]
            for token in TOKENS:
                frames.append({"choices": [{"delta": {"content": token}}]})
            for index, frame in enumerate(frames):
                piece = f"data: {json.dumps(frame)}\n\n"
                if index == 2:
                    piece = ": keep-alive\n\n" + piece
                self._chunk(piece.encode())
            self._chunk(b"data: [DONE]\n\n")
            self._chunk(b"")
            return

        # A whole answer, with its length declared.
        body = json.dumps({
            "choices": [{"message": {"role": "assistant", "content": "".join(TOKENS)}}]
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _chunk(self, payload: bytes) -> None:
        self.wfile.write(f"{len(payload):X}\r\n".encode() + payload + b"\r\n")
        self.wfile.flush()


def serve() -> tuple[HTTPServer, int]:
    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, server.server_address[1]


if __name__ == "__main__":
    server, port = serve()
    print(port, flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        server.shutdown()
