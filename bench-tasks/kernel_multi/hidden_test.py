# Versteckte Tests fuer kernel_multi (BENCH_PROJ = Projektordner). Der Agent sieht diese Datei nie.
import os, re, subprocess, sys
import pytest

PROJ = os.environ["BENCH_PROJ"]
GXX = os.environ.get("BENCH_GXX", "C:\\mingw64\\bin\\g++.exe" if os.name == "nt" else "g++")
EXE = os.path.join(PROJ, "kernel_hidden.exe" if os.name == "nt" else "kernel_hidden")


@pytest.fixture(scope="module")
def run():
    src = os.path.join(PROJ, "main.cpp")
    assert os.path.exists(src), "main.cpp fehlt"
    b = subprocess.run([GXX, "-std=c++17", "-Wall", "-Wextra", "-I", PROJ, src, "-o", EXE], capture_output=True, text=True)
    assert b.returncode == 0, b.stderr[:3000]
    r = subprocess.run([EXE], capture_output=True, text=True, timeout=20)
    return r.returncode, r.stdout.splitlines(), b.stderr, open(src, encoding="utf8", errors="replace").read()


def test_exit_code_0(run):
    assert run[0] == 0


def test_boot_order(run):
    lines = run[1]
    want = ["[hal]", "[mm]", "[main] heap", "[sched] ready", "[ipc] ready", "[console] ready"]
    idx = [next(i for i, l in enumerate(lines) if l.startswith(w)) for w in want]
    assert idx == sorted(idx)


def test_hal_board(run):
    assert any(l == "[hal] board=forge-sim ram=256KiB cpu=48MHz" for l in run[1])


def test_heap_region(run):
    assert any(re.fullmatch(r"\[main\] heap base=0x[0-9a-f]{5} pages=16", l) for l in run[1])


def test_spawn_three_tasks_in_order(run):
    names = [re.match(r"\[sched\] spawn (\w+) ", l).group(1) for l in run[1] if l.startswith("[sched] spawn ")]
    assert names == ["producer", "consumer", "watchdog"]


def test_five_messages_received(run):
    recv = [l for l in run[1] if re.fullmatch(r"\[t=\d+\] recv from=1 payload=\d+", l)]
    assert len(recv) == 5
    payloads = [int(re.search(r"payload=(\d+)", l).group(1)) for l in recv]
    assert payloads == sorted(payloads)


def test_watchdog_logs_every_third(run):
    wd = [l for l in run[1] if re.fullmatch(r"\[t=\d+\] watchdog alive", l)]
    assert len(wd) >= 1
    assert all(int(re.search(r"t=(\d+)", l).group(1)) % 3 == 0 for l in wd)


def test_all_tasks_exit(run):
    exits = [re.match(r"\[sched\] exit (\w+) ", l).group(1) for l in run[1] if l.startswith("[sched] exit ")]
    assert set(exits) == {"producer", "consumer", "watchdog"}
    assert exits.index("producer") < exits.index("consumer") < exits.index("watchdog")


def test_summary_line(run):
    m = [re.fullmatch(r"\[main\] ticks=(\d+) lines=(\d+) sent=(\d+) free=(\d+)", l) for l in run[1]]
    m = [x for x in m if x]
    assert len(m) == 1
    ticks, lines, sent, free = map(int, m[0].groups())
    assert sent == 5
    assert free == 256 - 16 - 3 * 4
    assert lines == 5 + len([l for l in run[1] if l.endswith("watchdog alive")])
    assert 5 <= ticks <= 8


def test_summary_is_last_line(run):
    assert run[1][-1].startswith("[main] ticks=")


def test_uses_all_layers(run):
    src = run[3]
    for inc in ["hal/hal.h", "mm/allocator.h", "sched/scheduler.h", "ipc/channel.h", "drivers/console.h"]:
        assert inc in src, inc
    assert "runUntilIdle" in src and "Channel<4>" in src.replace(" ", "") and "statusName" in src


def test_no_warnings(run):
    assert "warning" not in run[2].lower()


def test_headers_untouched(run):
    import hashlib
    here = os.path.dirname(os.path.abspath(__file__))
    for rel in ["kernel/types.h", "hal/hal.h", "mm/allocator.h", "sched/scheduler.h", "ipc/channel.h", "drivers/console.h"]:
        a = open(os.path.join(here, "seed", rel), "rb").read()
        b = open(os.path.join(PROJ, rel), "rb").read()
        assert hashlib.sha256(a).hexdigest() == hashlib.sha256(b).hexdigest(), rel
