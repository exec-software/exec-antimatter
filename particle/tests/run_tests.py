#!/usr/bin/env python3
"""Particle's checks.

Three kinds, because Particle has three kinds of thing that can be wrong.

`pure.matrix` covers what is a function of its arguments -- JSON escaping, the
request body, command parsing, the transcript's layout, the settings template --
and is compared against `pure.expected` byte for byte.

The wire is checked against `fake_server.py` rather than a model: a model's
answer is different every time, and what needs checking is that each SHAPE of
answer is read correctly. The real binary is run as a person would run it, with
settings pointing at the fake server, so the settings file, the argument
parsing, the transport and the parsing are all in the path.

The surface is checked on a pseudo-terminal, because there is no other way to
find out whether it draws, and because two of its properties cannot be observed
from inside the program: that a burst of keys arriving together is not dropped,
and that the terminal is given back on the way out.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time
from contextlib import contextmanager
from pathlib import Path
from queue import Empty

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PAGES = sorted((ROOT / "src" / "particle").glob("*.matrix"))

# The build runs this file with `python -I`, which leaves its directory off sys.path.
sys.path.insert(0, str(HERE))
import fake_server  # noqa: E402

WINDOW_ROWS = 24
WINDOW_COLUMNS = 80


def compile_program(compiler: str, includes: list[str], sources: list[Path], into: Path, named: str) -> Path:
    program = into / named
    command = [compiler]
    for include in includes:
        command += ["-I", include]
    command += ["-o", str(program)]
    command += [str(source) for source in sources]
    done = subprocess.run(command, capture_output=True, text=True, timeout=900)
    if done.returncode != 0 or not program.exists():
        raise AssertionError(f"{named} did not compile:\n{done.stdout}{done.stderr}")
    return program


def compare(observed: str, expected_path: Path, what: str) -> None:
    if not expected_path.exists():
        expected_path.write_text(observed)
        raise AssertionError(f"{expected_path.name} did not exist and was written; review it and run again")
    expected = expected_path.read_text()
    if observed.rstrip("\n") != expected.rstrip("\n"):
        raise AssertionError(
            f"{what} differs from {expected_path.name}\n"
            f"--- expected ---\n{expected}\n--- observed ---\n{observed}\n")


def plain(stream: bytes) -> str:
    """The stream with its escape sequences taken out.

    Needed because the title carries a travelling highlight, which means the
    word on screen arrives as several runs with a colour change between them. A
    check that searched the raw bytes for the word would fail on a surface that
    is drawing correctly.
    """
    import re
    text = stream.decode(errors="replace")
    text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
    return text


def settings_for(home: Path, port: int, model: str) -> dict:
    """A settings file pointing at the fake server, and the environment to find it."""
    home.mkdir(parents=True, exist_ok=True)
    (home / "particle.nildata").write_text(
        "nildata 1\n"
        "object\n"
        '  name is "fake"\n'
        '  host is "127.0.0.1"\n'
        f"  port is {port}\n"
        f'  model is "{model}"\n'
        "  timeoutMilliseconds is 20000\n"
        '  systemPrompt is ""\n'
        "end object\n")
    env = dict(os.environ)
    env["ANTIMATTER_HOME"] = str(home)
    return env


def run_particle(program: Path, arguments: list[str], env: dict) -> subprocess.CompletedProcess:
    return subprocess.run([str(program)] + arguments, capture_output=True, text=True, timeout=120, env=env)


def check_wire(program: Path, scratch: Path) -> None:
    server, port = fake_server.serve()
    try:
        env = settings_for(scratch / "home", port, "fake-small")

        listed = run_particle(program, ["models"], env)
        if listed.returncode != 0 or "fake-small" not in listed.stdout or "fake-large" not in listed.stdout:
            raise AssertionError(f"`particle models` did not list the server's models: {listed.stdout}{listed.stderr}")
        if "* fake-small" not in listed.stdout:
            raise AssertionError(f"`particle models` did not mark the chosen model: {listed.stdout}")

        asked = run_particle(program, ["ask", "what is a particle"], env)
        if asked.returncode != 0:
            raise AssertionError(f"`particle ask` failed: {asked.stdout}{asked.stderr}")
        if asked.stdout.strip() != "A particle is small.":
            raise AssertionError(f"`particle ask` did not read the answer back: {asked.stdout!r}")

        displayed = run_particle(program, ["ask", fake_server.DISPLAY_QUESTION], env)
        assert displayed.returncode == 0
        assert displayed.stdout.strip() == "Café 日� then text.", "plain output changed text or wrote a control character"

        seen = run_particle(program, ["doctor"], env)
        if seen.returncode != 0 or "Particle is ready." not in seen.stdout:
            raise AssertionError(f"`particle doctor` did not pass against a working server: {seen.stdout}")

        # A model the server does not hold. The server's own words have to
        # reach the person; a status code on its own is not an answer.
        wrong = settings_for(scratch / "wrong", port, "no-such-model")
        refused = run_particle(program, ["ask", "anything"], wrong)
        if refused.returncode == 0:
            raise AssertionError("`particle ask` succeeded against a model the server refused")
        if "that model is not loaded" not in refused.stdout:
            raise AssertionError(f"the server's own message did not reach the person: {refused.stdout!r}")

        # Nothing listening. The failure has to name the address rather than
        # blame the model.
        absent = settings_for(scratch / "absent", 1, "fake-small")
        nowhere = run_particle(program, ["doctor"], absent)
        if nowhere.returncode == 0:
            raise AssertionError("`particle doctor` passed with nothing listening")
        if "did not answer" not in nowhere.stdout:
            raise AssertionError(f"a server that is not there was not reported as such: {nowhere.stdout!r}")
    finally:
        server.shutdown()
        server.server_close()


class ChatSurface:
    def __init__(self, controller: int):
        self.controller = controller
        self.output = bytearray()

    def enter(self, line: str) -> int:
        return self.press(line.encode() + b"\r")

    def press(self, keys: bytes) -> int:
        offset = len(self.output)
        os.write(self.controller, keys)
        return offset

    def expect(self, expected: str | bytes, after: int = 0) -> None:
        deadline = time.monotonic() + 12
        while True:
            recent = bytes(self.output[after:])
            if (expected in recent if isinstance(expected, bytes) else expected in plain(recent)):
                return
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            if not select.select([self.controller], [], [], remaining)[0]:
                break
            try:
                chunk = os.read(self.controller, 65536)
            except OSError:
                break
            if not chunk:
                break
            self.output.extend(chunk)
        raise AssertionError(f"the surface did not show {expected!r}: {plain(bytes(self.output[-1200:]))}")


@contextmanager
def particle_surface(program: Path, arguments: list[str], env: dict):
    child, controller = pty.fork()
    if child == 0:
        try:
            os.execve(str(program), [str(program), *arguments], {**env, "TERM": "xterm-256color"})
        finally:
            os._exit(127)

    try:
        fcntl.ioctl(controller, termios.TIOCSWINSZ,
                    struct.pack("HHHH", WINDOW_ROWS, WINDOW_COLUMNS, 0, 0))
        surface = ChatSurface(controller)
        surface.expect("ANTIMATTER · PARTICLE")
        surface.expect(b"\x1b[?1049h")
        yield surface
    finally:
        os.close(controller)
        exited, _ = os.waitpid(child, os.WNOHANG)
        if not exited:
            os.kill(child, signal.SIGKILL)
            os.waitpid(child, 0)


def check_surface(program: Path, scratch: Path) -> None:
    server, port = fake_server.serve()
    env = settings_for(scratch / "surface-home", port, "fake-small")
    try:
        with particle_surface(program, [], env) as surface:
            # A command pasted as one burst must be received whole.
            surface.expect("/save <path>", surface.enter("/help"))
            surface.expect("A particle is small.", surface.enter("what is a particle"))

            slow = surface.enter(fake_server.INTERRUPTED_QUESTION)
            surface.expect(fake_server.PARTIAL_REPLY, slow)
            stopped = surface.press(b"\x03")
            surface.expect("/resume to continue", stopped)
            assert b"\x1b[?1049l" not in surface.output, "Ctrl+C exited instead of stopping the turn"
            surface.expect(fake_server.CONTINUED_REPLY, surface.enter("/resume"))
            assert server.requests[-1]["messages"][-3:] == [
                {"role": "user", "content": fake_server.INTERRUPTED_QUESTION},
                {"role": "assistant", "content": fake_server.PARTIAL_REPLY},
                {"role": "user", "content": fake_server.CONTINUE_QUESTION},
            ], "resume did not submit the retained partial reply as context"

            waiting = surface.enter(fake_server.EMPTY_QUESTION)
            assert server.waiting_for_headers.wait(timeout=12), "the slow request did not reach the model"
            surface.expect("thinking", waiting)
            surface.expect("/resume to continue", surface.press(b"\x03"))
            surface.expect(fake_server.RETRIED_REPLY, surface.enter("/resume"))
            prompts = [message["content"] for message in server.requests[-1]["messages"] if message["role"] == "user"]
            assert prompts[-1] == fake_server.EMPTY_QUESTION
            assert prompts.count(fake_server.EMPTY_QUESTION) == 1, "retry duplicated the original question"

            quit_started = surface.press(b"\x03")
            surface.expect(b"\x1b[?1049l", quit_started)
            surface.expect(b"\x1b[?25h", quit_started)
            assert "what is a particle\r\n" not in plain(bytes(surface.output)), "raw mode echoed typing"
    finally:
        server.release.set()
        server.shutdown()
        server.server_close()


def check_shared_history(program: Path, scratch: Path) -> None:
    model, model_port = fake_server.serve()
    host, host_port = fake_server.serve_history()
    profile = scratch / "shared-home"
    env = settings_for(profile, model_port, "fake-small")
    with open(
        profile / "particle-history.json", "w", opener=lambda path, flags: os.open(path, flags, 0o600)
    ) as discovery:
        json.dump({"version": 1, "port": host_port, "token": fake_server.HISTORY_TOKEN}, discovery)

    def expect_write(identifier: str | None, revision: int | None, user: str, assistant: str,
                     interrupted: bool) -> str:
        try:
            target, exchange = host.writes.get(timeout=12)
        except Empty:
            raise AssertionError(f"Particle did not save {user!r} to shared history") from None
        if identifier is not None:
            assert target == identifier, f"Particle saved to {target!r} instead of {identifier!r}"
        assert exchange.get("revision") == revision, f"Particle sent a stale or incorrect revision: {exchange!r}"
        assert exchange.get("user") == user and exchange.get("assistant") == assistant, exchange
        assert exchange.get("interrupted", False) is interrupted, exchange
        return target

    try:
        listed = run_particle(program, ["chats"], env)
        assert listed.returncode == 0, f"`particle chats` failed: {listed.stdout}{listed.stderr}"
        for entry in (fake_server.DESKTOP_CHAT_ID, fake_server.DESKTOP_TITLE, fake_server.ARCHIVE_CHAT_ID):
            assert entry in listed.stdout, f"missing {entry!r} from `particle chats`: {listed.stdout}"

        with particle_surface(program, ["resume", fake_server.DESKTOP_CHAT_ID], env) as surface:
            surface.expect(fake_server.DESKTOP_REPLY)
            surface.expect(fake_server.ARCHIVE_TITLE, surface.enter("/chats"))
            surface.expect(fake_server.ARCHIVE_MESSAGE, surface.enter(f"/open {fake_server.ARCHIVE_CHAT_ID}"))
            surface.expect(fake_server.DESKTOP_REPLY, surface.enter(f"/open {fake_server.DESKTOP_CHAT_ID}"))

            question = "Continue this chat from Particle."
            answer = "A particle is small."
            surface.expect(answer, surface.enter(question))
            expect_write(fake_server.DESKTOP_CHAT_ID, 7, question, answer, False)
            assert model.requests[-1]["model"] == "fake-small"
            assert model.requests[-1]["messages"] == [
                {"role": "user", "content": fake_server.DESKTOP_QUESTION},
                {"role": "assistant", "content": fake_server.DESKTOP_REPLY},
                {"role": "user", "content": question},
            ], "Particle did not pass desktop context to its model"

            surface.expect(fake_server.PARTIAL_REPLY, surface.enter(fake_server.INTERRUPTED_QUESTION))
            surface.expect("/resume to continue", surface.press(b"\x03"))
            expect_write(fake_server.DESKTOP_CHAT_ID, 8, fake_server.INTERRUPTED_QUESTION,
                         fake_server.PARTIAL_REPLY, True)
            surface.expect(b"\x1b[?1049l", surface.press(b"\x03"))

        # An interrupted chat is the default resume target even after switching chats on desktop.
        host.active = fake_server.ARCHIVE_CHAT_ID
        with particle_surface(program, ["resume"], env) as surface:
            surface.expect(fake_server.PARTIAL_REPLY)
            surface.expect("/resume to continue")
            surface.expect(fake_server.CONTINUED_REPLY, surface.enter("/resume"))
            expect_write(fake_server.DESKTOP_CHAT_ID, 9, fake_server.CONTINUE_QUESTION,
                         fake_server.CONTINUED_REPLY, False)
            assert model.requests[-1]["messages"][-3:] == [
                {"role": "user", "content": fake_server.INTERRUPTED_QUESTION},
                {"role": "assistant", "content": fake_server.PARTIAL_REPLY},
                {"role": "user", "content": fake_server.CONTINUE_QUESTION},
            ], "the reopened chat did not carry over the interrupted reply"

            # Desktop or mobile can advance a chat while Particle still has it open.
            desktop_turn = [
                {"role": "user", "content": "Continue on Antimatter desktop."},
                {"role": "assistant", "content": "This reply was added outside Particle."},
            ]
            chat = host.chats[fake_server.DESKTOP_CHAT_ID]
            chat["messages"].extend(desktop_turn)
            chat["revision"] += 1
            question = "Continue from the latest Antimatter reply."
            surface.enter(question)
            expect_write(fake_server.DESKTOP_CHAT_ID, 11, question, "A particle is small.", False)
            assert model.requests[-1]["messages"][-3:] == [
                *desktop_turn, {"role": "user", "content": question},
            ], "Particle used stale history after another client updated the chat"
            surface.expect("stream ended early", surface.enter(fake_server.DROPPED_QUESTION))
            expect_write(fake_server.DESKTOP_CHAT_ID, 12, fake_server.DROPPED_QUESTION,
                         fake_server.DROPPED_REPLY, True)
            surface.expect(fake_server.FINISHED_REPLY, surface.enter(fake_server.FINISHED_QUESTION))
            expect_write(fake_server.DESKTOP_CHAT_ID, 13, fake_server.FINISHED_QUESTION,
                         fake_server.FINISHED_REPLY, False)
            host.active = fake_server.ARCHIVE_CHAT_ID
            surface.expect(fake_server.ARCHIVE_MESSAGE, surface.enter("/open"))

        with particle_surface(program, [], env) as surface:
            question = "Start a new chat in Particle."
            answer = "A particle is small."
            surface.expect(answer, surface.enter(question))
            new_chat = expect_write(None, None, question, answer, False)
            assert new_chat not in (fake_server.DESKTOP_CHAT_ID, fake_server.ARCHIVE_CHAT_ID)
            assert model.requests[-1]["messages"] == [{"role": "user", "content": question}]
            assert host.chats[new_chat]["messages"][-1] == {"role": "assistant", "content": answer}
    finally:
        model.release.set()
        model.shutdown()
        model.server_close()
        host.shutdown()
        host.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler", required=True)
    parser.add_argument("--nilstd", required=True)
    parser.add_argument("--nilshell", required=True)
    arguments = parser.parse_args()

    includes = [arguments.nilstd, arguments.nilshell, str(ROOT / "src")]

    with tempfile.TemporaryDirectory(prefix="particle-tests-") as held:
        scratch = Path(held)

        pure = compile_program(arguments.compiler, includes, [HERE / "pure.matrix"], scratch, "pure")
        done = subprocess.run([str(pure)], capture_output=True, text=True, timeout=300)
        if done.returncode != 0:
            raise AssertionError(f"the pure fixture exited {done.returncode}:\n{done.stderr}")
        compare(done.stdout, HERE / "pure.expected", "escaping, bodies, commands and layout")

        program = compile_program(arguments.compiler, includes,
                                  [ROOT / "src" / "particle" / "main.matrix"], scratch, "particle")
        check_wire(program, scratch)
        check_surface(program, scratch)
        check_shared_history(program, scratch)

    print("particle: escaping, bodies, commands and layout exact; the four wire shapes read correctly; "
          "the surface draws, handles interruption, resumes, gives the terminal back, and shares desktop history")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except AssertionError as failure:
        print(f"error: {failure}", file=sys.stderr)
        sys.exit(1)
