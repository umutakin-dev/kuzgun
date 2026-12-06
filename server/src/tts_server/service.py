"""Registers the server to start at login, per user, on each OS (000070).

Without WebGPU the server is the only way to hear Kokoro, and a server the
reader has to remember to start is one they will forget. So the install puts
it in the OS's own per-user login mechanism and the reader never thinks about
it again:

- macOS: a launchd agent in ~/Library/LaunchAgents
- Linux: a systemd user unit in ~/.config/systemd/user
- Windows: a value under HKCU\\...\\Run, started with pythonw so no console
  window sits open all day

All per user, none needing admin rights. Like alignment.py and device.py this
module must not import torch, numpy or soundfile: the cheap test run covers it,
and registering a service has no reason to load a model.

The command it registers is this interpreter running `-m tts_server serve`.
Under `uv tool install` that interpreter is the tool's own venv, which stays
put across `uv tool upgrade`, so the registered path does not go stale.
"""

from __future__ import annotations

import json
import os
import pathlib
import plistlib
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from typing import Callable, Sequence

NAME = "read-aloud-server"
LAUNCHD_LABEL = "io.github.umutakin-dev.read-aloud-server"
WINDOWS_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
WINDOWS_RUN_VALUE = "ReadAloudServer"

# A runner takes the command and quiet=True for a call whose failure is
# expected and means nothing, so its output does not read as an error.
Runner = Callable[..., int]


class ServiceError(RuntimeError):
    """A login service could not be set up; the message says what to do."""


def default_runner(cmd: Sequence[str], quiet: bool = False) -> int:
    out = subprocess.DEVNULL if quiet else None
    return subprocess.run(list(cmd), check=False, stdout=out, stderr=out).returncode


def serve_command(
    python: str,
    platform: str,
    log_file: pathlib.Path | None = None,
    pid_file: pathlib.Path | None = None,
) -> list[str]:
    """What the login service runs.

    On Windows the console interpreter would open a window for as long as the
    server lives, so the windowless pythonw beside it runs instead. pythonw has
    no stdout or stderr at all, so the server is told where to log, and where
    to record its PID so reinstall and uninstall can stop it cleanly.
    """
    if platform == "win32":
        candidate = pathlib.Path(python).with_name("pythonw.exe")
        python = str(candidate) if candidate.exists() else python
    cmd = [python, "-m", "tts_server", "serve"]
    if log_file is not None:
        cmd += ["--log-file", str(log_file)]
    if pid_file is not None:
        cmd += ["--pid-file", str(pid_file)]
    return cmd


# ─── macOS ────────────────────────────────────────────────────────────────────


def launchd_paths(home: pathlib.Path) -> tuple[pathlib.Path, pathlib.Path]:
    plist = home / "Library" / "LaunchAgents" / f"{LAUNCHD_LABEL}.plist"
    log = home / "Library" / "Logs" / f"{NAME}.log"
    return plist, log


def launchd_plist(cmd: Sequence[str], log: pathlib.Path) -> bytes:
    return plistlib.dumps(
        {
            "Label": LAUNCHD_LABEL,
            "ProgramArguments": list(cmd),
            "RunAtLoad": True,
            # Restart after a crash, but not after a clean exit, so stopping it
            # on purpose sticks until the next login.
            "KeepAlive": {"SuccessfulExit": False},
            "StandardOutPath": str(log),
            "StandardErrorPath": str(log),
        }
    )


def _launchd_bootout(
    uid: int,
    run: Runner,
    sleep: Callable[[float], None] = time.sleep,
    timeout: float = 5.0,
    interval: float = 0.1,
) -> None:
    """Unloads the agent and waits until launchd finishes removing it.

    `launchctl bootout` returns asynchronously while the old process is still
    shutting down (uvicorn takes ~200-300ms); an immediate `launchctl bootstrap`
    races that teardown and fails with `Bootstrap failed: 5: Input/output error`
    (000080). Both `bootout` and `print` run quiet because non-zero exits are
    expected when the agent was not loaded or has finished unloading.
    """
    target = f"gui/{uid}/{LAUNCHD_LABEL}"
    run(["launchctl", "bootout", target], quiet=True)
    steps = max(1, int(timeout / interval))
    for _ in range(steps):
        if run(["launchctl", "print", target], quiet=True) != 0:
            return
        sleep(interval)


def _launchd_install(home, python, run, uid, sleep=time.sleep) -> list[str]:
    plist, log = launchd_paths(home)
    plist.parent.mkdir(parents=True, exist_ok=True)
    log.parent.mkdir(parents=True, exist_ok=True)
    plist.write_bytes(launchd_plist(serve_command(python, "darwin"), log))
    # bootout first, so installing twice replaces the agent instead of failing
    # because it is already loaded, and wait for teardown before bootstrapping.
    _launchd_bootout(uid, run, sleep=sleep)
    if run(["launchctl", "bootstrap", f"gui/{uid}", str(plist)]) != 0:
        raise ServiceError(f"launchctl could not load {plist}")
    return [f"Installed {plist}", f"Logs go to {log}"]


def _launchd_uninstall(home, run, uid, sleep=time.sleep) -> list[str]:
    plist, _ = launchd_paths(home)
    # Not loaded is fine here too; what was removed is reported below.
    _launchd_bootout(uid, run, sleep=sleep)
    if plist.exists():
        plist.unlink()
        return [f"Removed {plist}"]
    return ["No login service was installed"]


# ─── Linux ────────────────────────────────────────────────────────────────────


def systemd_path(home: pathlib.Path, env: dict) -> pathlib.Path:
    config = pathlib.Path(env.get("XDG_CONFIG_HOME") or home / ".config")
    return config / "systemd" / "user" / f"{NAME}.service"


def systemd_unit(cmd: Sequence[str]) -> str:
    # systemd splits ExecStart on spaces itself; quote each word so a home
    # directory with a space in it survives.
    exec_start = " ".join(f'"{part}"' if " " in part else part for part in cmd)
    return (
        "[Unit]\n"
        "Description=Read Aloud Kokoro TTS server\n"
        "\n"
        "[Service]\n"
        f"ExecStart={exec_start}\n"
        "Restart=on-failure\n"
        "RestartSec=5\n"
        "\n"
        "[Install]\n"
        # A user unit in default.target starts when the user logs in.
        "WantedBy=default.target\n"
    )


def _systemd_install(home, python, run, env) -> list[str]:
    if shutil.which("systemctl") is None:
        raise ServiceError(
            "systemctl was not found, so there is no systemd user session to "
            f"start the server at login. Run `{NAME} serve` from your desktop's "
            "autostart settings instead."
        )
    unit = systemd_path(home, env)
    unit.parent.mkdir(parents=True, exist_ok=True)
    unit.write_text(systemd_unit(serve_command(python, "linux")), encoding="utf-8")
    run(["systemctl", "--user", "daemon-reload"])
    if run(["systemctl", "--user", "enable", "--now", f"{NAME}.service"]) != 0:
        raise ServiceError(f"systemctl could not enable {unit}")
    return [f"Installed {unit}", f"Logs: journalctl --user -u {NAME}"]


def _systemd_uninstall(home, run, env) -> list[str]:
    unit = systemd_path(home, env)
    if not unit.exists():
        return ["No login service was installed"]
    run(["systemctl", "--user", "disable", "--now", f"{NAME}.service"])
    unit.unlink()
    run(["systemctl", "--user", "daemon-reload"])
    return [f"Removed {unit}"]


# ─── Windows ──────────────────────────────────────────────────────────────────


def windows_log_path(env: dict, home: pathlib.Path) -> pathlib.Path:
    base = pathlib.Path(env.get("LOCALAPPDATA") or home / "AppData" / "Local")
    return base / NAME / "server.log"


def windows_pid_path(env: dict, home: pathlib.Path) -> pathlib.Path:
    base = pathlib.Path(env.get("LOCALAPPDATA") or home / "AppData" / "Local")
    return base / NAME / "server.pid"


def _windows_is_python_pid(pid: int) -> bool:
    """Checks that a PID still belongs to python/pythonw before stopping it,
    so a stale PID file after a reboot can never terminate an unrelated app."""
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        result = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            check=False,
            creationflags=flags,
        )
    except OSError:
        return False
    first = result.stdout.strip().splitlines()[0] if result.stdout.strip() else ""
    image = first.split(",", 1)[0].strip().strip('"').lower()
    return image in ("python.exe", "pythonw.exe")


def _windows_stop_pid(pid: int) -> bool:
    if pid <= 0 or not _windows_is_python_pid(pid):
        return False
    try:
        os.kill(pid, signal.SIGTERM)
        return True
    except OSError:
        return False


def _stop_from_pid_file(pid_file: pathlib.Path, stop: Callable[[int], bool]) -> bool:
    if not pid_file.exists():
        return False
    stopped = False
    try:
        pid = int(pid_file.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        pid = 0
    if pid > 0:
        stopped = bool(stop(pid))
    try:
        pid_file.unlink(missing_ok=True)
    except OSError:
        pass
    return stopped


def _windows_install(home, python, env, registry, start, stop) -> list[str]:
    log = windows_log_path(env, home)
    pid_file = windows_pid_path(env, home)
    log.parent.mkdir(parents=True, exist_ok=True)
    # Replace any already-running login-service instance so reinstalling never
    # collides on port 7860, matching launchctl bootout / systemctl enable --now.
    _stop_from_pid_file(pid_file, stop)
    cmd = serve_command(python, "win32", log, pid_file)
    registry.set(WINDOWS_RUN_VALUE, subprocess.list2cmdline(cmd))
    # The Run key only acts at the next login; start it now as well, so the
    # reader does not have to log out to use what they just installed.
    start(cmd)
    return [f"Registered {WINDOWS_RUN_VALUE} to start at login", f"Logs go to {log}"]


def _windows_uninstall(home, env, registry, stop) -> list[str]:
    pid_file = windows_pid_path(env, home)
    removed = registry.delete(WINDOWS_RUN_VALUE)
    stopped = _stop_from_pid_file(pid_file, stop)
    if not removed and not stopped:
        return ["No login service was installed"]
    lines = []
    if removed:
        lines.append(f"Removed {WINDOWS_RUN_VALUE} from login")
    if stopped:
        lines.append("Stopped the running server")
    return lines


class _WinRegistry:
    """HKCU\\...\\Run, through winreg; only ever built on Windows."""

    def get(self, name: str) -> str | None:
        import winreg

        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, WINDOWS_RUN_KEY, 0, winreg.KEY_QUERY_VALUE) as key:
                value, _ = winreg.QueryValueEx(key, name)
                return str(value)
        except FileNotFoundError:
            return None

    def set(self, name: str, value: str) -> None:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, WINDOWS_RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            winreg.SetValueEx(key, name, 0, winreg.REG_SZ, value)

    def delete(self, name: str) -> bool:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, WINDOWS_RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            try:
                winreg.DeleteValue(key, name)
            except FileNotFoundError:
                return False
        return True


def _windows_start(cmd: Sequence[str]) -> None:
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    subprocess.Popen(list(cmd), creationflags=flags, close_fds=True)


# ─── Health & status ──────────────────────────────────────────────────────────


def check_health(host: str = "127.0.0.1", port: int = 7860, timeout: float = 2.0) -> tuple[bool, str]:
    """Probes /api/health using only stdlib so status stays free of httpx/torch."""
    url = f"http://{host}:{port}/api/health"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            if resp.status != 200:
                return False, f"HTTP {resp.status}"
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("status") == "ok":
                return True, str(data.get("engine") or "kokoro")
            return False, f"unexpected response: {data}"
    except urllib.error.URLError as err:
        return False, str(err.reason)
    except (OSError, ValueError) as err:
        return False, str(err)


# ─── Entry points ─────────────────────────────────────────────────────────────


def install(
    *,
    platform: str = sys.platform,
    home: pathlib.Path | None = None,
    python: str = sys.executable,
    env: dict | None = None,
    run: Runner = default_runner,
    registry=None,
    start: Callable[[Sequence[str]], None] = _windows_start,
    stop: Callable[[int], bool] = _windows_stop_pid,
    uid: int | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> list[str]:
    """Registers the server to start at login and starts it now."""
    home = home or pathlib.Path.home()
    env = os.environ if env is None else env
    if platform == "darwin":
        return _launchd_install(home, python, run, os.getuid() if uid is None else uid, sleep=sleep)
    if platform.startswith("linux"):
        return _systemd_install(home, python, run, env)
    if platform == "win32":
        return _windows_install(home, python, env, registry or _WinRegistry(), start, stop)
    raise ServiceError(f"No login service is known for {platform}")


def uninstall(
    *,
    platform: str = sys.platform,
    home: pathlib.Path | None = None,
    env: dict | None = None,
    run: Runner = default_runner,
    registry=None,
    stop: Callable[[int], bool] = _windows_stop_pid,
    uid: int | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> list[str]:
    """Stops the login service and removes it."""
    home = home or pathlib.Path.home()
    env = os.environ if env is None else env
    if platform == "darwin":
        return _launchd_uninstall(home, run, os.getuid() if uid is None else uid, sleep=sleep)
    if platform.startswith("linux"):
        return _systemd_uninstall(home, run, env)
    if platform == "win32":
        return _windows_uninstall(home, env, registry or _WinRegistry(), stop)
    raise ServiceError(f"No login service is known for {platform}")


def status(
    *,
    platform: str = sys.platform,
    home: pathlib.Path | None = None,
    env: dict | None = None,
    registry=None,
    host: str = "127.0.0.1",
    port: int = 7860,
    probe: Callable[[str, int], tuple[bool, str]] = check_health,
) -> tuple[bool, list[str]]:
    """Reports whether the login service is installed and the server is answering."""
    home = home or pathlib.Path.home()
    env = os.environ if env is None else env

    if platform == "darwin":
        plist, log = launchd_paths(home)
        installed = plist.exists()
        location = str(plist)
        log_hint = str(log)
    elif platform.startswith("linux"):
        unit = systemd_path(home, env)
        installed = unit.exists()
        location = str(unit)
        log_hint = f"journalctl --user -u {NAME}"
    elif platform == "win32":
        reg = registry or _WinRegistry()
        installed = reg.get(WINDOWS_RUN_VALUE) is not None
        location = rf"HKCU\{WINDOWS_RUN_KEY}\{WINDOWS_RUN_VALUE}"
        log_hint = str(windows_log_path(env, home))
    else:
        raise ServiceError(f"No login service is known for {platform}")

    healthy, detail = probe(host, port)
    lines = [
        f"Login service: installed ({location})" if installed else "Login service: not installed",
        (
            f"Server: running on http://{host}:{port} ({detail})"
            if healthy
            else f"Server: not running on http://{host}:{port} ({detail})"
        ),
        f"Logs: {log_hint}",
    ]
    return healthy, lines
