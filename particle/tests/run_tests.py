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
import os
import select
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PAGES = sorted((ROOT / "src" / "particle").glob("*.matrix"))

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
    sys.path.insert(0, str(HERE))
    import fake_server  # noqa: E402  -- beside this file, started in this process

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


def check_surface(program: Path, scratch: Path) -> None:
    import fcntl
    import pty
    import struct
    import termios

    sys.path.insert(0, str(HERE))
    import fake_server  # noqa: E402

    server, port = fake_server.serve()
    env = settings_for(scratch / "surface-home", port, "fake-small")
    try:
        child, controller = pty.fork()
        if child == 0:
            try:
                os.environ.clear()
                os.environ.update(env)
                os.environ["TERM"] = "xterm-256color"
                os.execv(str(program), [str(program)])
            finally:
                os._exit(127)

        fcntl.ioctl(controller, termios.TIOCSWINSZ,
                    struct.pack("HHHH", WINDOW_ROWS, WINDOW_COLUMNS, 0, 0))
        produced = b""

        def pump(seconds: float) -> None:
            nonlocal produced
            until = time.time() + seconds
            while time.time() < until:
                readable, _, _ = select.select([controller], [], [], 0.1)
                if not readable:
                    continue
                try:
                    chunk = os.read(controller, 65536)
                except OSError:
                    return
                if not chunk:
                    return
                produced += chunk

        pump(1.5)
        if "ANTIMATTER · PARTICLE" not in plain(produced):
            raise AssertionError("the surface did not draw its header; it wrote: "
                                 + repr(produced[:400]))
        if b"\x1b[?1049h" not in produced:
            raise AssertionError("the surface did not take the alternate screen")

        # A whole command written in one go, the way a paste arrives. Every
        # byte of it has to be noticed: dropping all but the first is the
        # failure this exists to catch.
        os.write(controller, b"/help\r")
        pump(1.5)
        if "/save <path>" not in plain(produced):
            raise AssertionError("a command typed in one burst was not received whole")

        # A question, answered by the fake server over a stream.
        os.write(controller, b"what is a particle\r")
        pump(3.0)
        if "A particle is small." not in plain(produced):
            raise AssertionError("a streamed answer did not reach the screen")

        os.write(controller, b"\x03")
        pump(1.5)
        try:
            _, status = os.waitpid(child, os.WNOHANG)
        except ChildProcessError:
            status = 0
        if b"\x1b[?1049l" not in produced:
            raise AssertionError("the surface did not leave the alternate screen")
        if b"\x1b[?25h" not in produced:
            raise AssertionError("the cursor was never shown again")
        if "what is a particle\r\n" in plain(produced):
            raise AssertionError("the terminal echoed what was typed, so raw mode was not in force")

        try:
            os.kill(child, 9)
            os.waitpid(child, 0)
        except (ProcessLookupError, ChildProcessError):
            pass
        os.close(controller)
    finally:
        server.shutdown()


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

    print("particle: escaping, bodies, commands and layout exact; the four wire shapes read correctly; "
          "the surface draws, takes a burst of keys whole, streams an answer and gives the terminal back")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except AssertionError as failure:
        print(f"error: {failure}", file=sys.stderr)
        sys.exit(1)
