"""Covers the login service from #000070.

The reader without WebGPU needs the server running, and the point of the login
service is that they never have to remember to start it. These run each OS's
install against a temporary home with the system calls recorded, not made, so
they pass on any OS and touch nothing real.
"""

import pathlib
import plistlib
import subprocess
import sys

import pytest

from tts_server import cli, service

PYTHON = "/home/reader/.local/share/uv/tools/tts-server/bin/python"


class Recorder:
    def __init__(self, fail=(), print_alive=0):
        self.calls = []
        self.quiet = []
        self.fail = set(fail)
        self.print_alive = print_alive

    def __call__(self, cmd, quiet=False):
        self.calls.append(list(cmd))
        self.quiet.append(quiet)
        if cmd[:2] == ["launchctl", "print"]:
            if self.print_alive > 0:
                self.print_alive -= 1
                return 0
            return 113
        return 1 if cmd[1] in self.fail or (len(cmd) > 2 and cmd[2] in self.fail) else 0


class FakeRegistry:
    def __init__(self):
        self.values = {}

    def get(self, name):
        return self.values.get(name)

    def set(self, name, value):
        self.values[name] = value

    def delete(self, name):
        return self.values.pop(name, None) is not None


def test_service_module_stays_free_of_torch():
    # The cheap CI run imports it without torch installed; a stray import would
    # only show up there.
    for heavy in ("torch", "numpy", "soundfile", "kokoro", "tts_server.main"):
        assert heavy not in sys.modules


def test_the_service_runs_this_interpreter_as_the_server():
    assert service.serve_command(PYTHON, "linux") == [PYTHON, "-m", "tts_server", "serve"]


def test_windows_runs_without_a_console_window(tmp_path):
    python = tmp_path / "python.exe"
    python.touch()
    (tmp_path / "pythonw.exe").touch()
    cmd = service.serve_command(str(python), "win32", tmp_path / "server.log")
    assert cmd[0] == str(tmp_path / "pythonw.exe")
    assert cmd[-2:] == ["--log-file", str(tmp_path / "server.log")]


class TestMacOS:
    def install(self, tmp_path, run, sleep=lambda _s: None):
        return service.install(
            platform="darwin", home=tmp_path, python=PYTHON, run=run, uid=501, sleep=sleep
        )

    def test_writes_an_agent_that_starts_at_login(self, tmp_path):
        self.install(tmp_path, Recorder())
        plist, log = service.launchd_paths(tmp_path)
        agent = plistlib.loads(plist.read_bytes())
        assert agent["Label"] == service.LAUNCHD_LABEL
        assert agent["ProgramArguments"] == [PYTHON, "-m", "tts_server", "serve"]
        assert agent["RunAtLoad"] is True
        assert agent["KeepAlive"] == {"SuccessfulExit": False}
        assert agent["StandardErrorPath"] == str(log)

    def test_loads_it_now_and_replaces_an_earlier_one(self, tmp_path):
        run = Recorder()
        self.install(tmp_path, run)
        assert [c[:2] for c in run.calls] == [
            ["launchctl", "bootout"],
            ["launchctl", "print"],
            ["launchctl", "bootstrap"],
        ]

    def test_a_first_install_prints_no_boot_out_error(self, tmp_path):
        # The bootout and print probe fail whenever no agent was loaded yet,
        # which is every first install; neither message may show. The load stays
        # loud, since its failure is real.
        run = Recorder(fail={"bootout"})
        self.install(tmp_path, run)
        assert run.quiet == [True, True, False]

    def test_waits_for_bootout_teardown_before_bootstrapping(self, tmp_path):
        # launchctl bootout returns asynchronously while uvicorn shuts down;
        # bootstrap must wait until launchctl print reports the old service gone
        # so reinstall does not hit "Bootstrap failed: 5: Input/output error" (000080).
        run = Recorder(print_alive=3)
        sleeps = []
        self.install(tmp_path, run, sleep=sleeps.append)
        assert [c[:2] for c in run.calls] == [
            ["launchctl", "bootout"],
            ["launchctl", "print"],
            ["launchctl", "print"],
            ["launchctl", "print"],
            ["launchctl", "print"],
            ["launchctl", "bootstrap"],
        ]
        assert run.quiet == [True, True, True, True, True, False]
        assert len(sleeps) == 3

    def test_gives_up_waiting_after_timeout_and_still_attempts_bootstrap(self, tmp_path):
        run = Recorder(print_alive=999)
        sleeps = []
        self.install(tmp_path, run, sleep=sleeps.append)
        assert run.calls[0][:2] == ["launchctl", "bootout"]
        assert run.calls[-1][:2] == ["launchctl", "bootstrap"]
        assert len(sleeps) == 50

    def test_the_quiet_runner_swallows_output(self, capfd):
        script = "import sys; print('out'); print('err', file=sys.stderr); sys.exit(3)"
        assert service.default_runner([sys.executable, "-c", script], quiet=True) == 3
        assert capfd.readouterr() == ("", "")

    def test_a_failed_load_is_reported(self, tmp_path):
        with pytest.raises(service.ServiceError):
            self.install(tmp_path, Recorder(fail={"bootstrap"}))

    def test_uninstall_unloads_and_removes_it(self, tmp_path):
        self.install(tmp_path, Recorder())
        run = Recorder(print_alive=2)
        sleeps = []
        service.uninstall(platform="darwin", home=tmp_path, run=run, uid=501, sleep=sleeps.append)
        assert not service.launchd_paths(tmp_path)[0].exists()
        assert [c[:2] for c in run.calls] == [
            ["launchctl", "bootout"],
            ["launchctl", "print"],
            ["launchctl", "print"],
            ["launchctl", "print"],
        ]
        assert len(sleeps) == 2


class TestLinux:
    @pytest.fixture(autouse=True)
    def systemctl_present(self, monkeypatch):
        monkeypatch.setattr(service.shutil, "which", lambda name: "/usr/bin/" + name)

    def install(self, tmp_path, run, env=None):
        return service.install(
            platform="linux", home=tmp_path, python=PYTHON, run=run, env=env or {}
        )

    def test_writes_a_user_unit_started_at_login(self, tmp_path):
        self.install(tmp_path, Recorder())
        unit = (tmp_path / ".config/systemd/user/read-aloud-server.service").read_text()
        assert f"ExecStart={PYTHON} -m tts_server serve\n" in unit
        assert "Restart=on-failure" in unit
        assert "WantedBy=default.target" in unit

    def test_honours_xdg_config_home(self, tmp_path):
        self.install(tmp_path, Recorder(), env={"XDG_CONFIG_HOME": str(tmp_path / "cfg")})
        assert (tmp_path / "cfg/systemd/user/read-aloud-server.service").exists()

    def test_enables_and_starts_it_now(self, tmp_path):
        run = Recorder()
        self.install(tmp_path, run)
        assert ["systemctl", "--user", "enable", "--now", "read-aloud-server.service"] in run.calls

    def test_a_path_with_a_space_is_quoted(self):
        unit = service.systemd_unit(["/home/a reader/python", "-m", "tts_server", "serve"])
        assert 'ExecStart="/home/a reader/python" -m tts_server serve' in unit

    def test_without_systemd_it_says_what_to_do_instead(self, tmp_path, monkeypatch):
        monkeypatch.setattr(service.shutil, "which", lambda name: None)
        with pytest.raises(service.ServiceError, match="autostart"):
            self.install(tmp_path, Recorder())

    def test_uninstall_disables_and_removes_it(self, tmp_path):
        self.install(tmp_path, Recorder())
        run = Recorder()
        service.uninstall(platform="linux", home=tmp_path, run=run, env={})
        assert not (tmp_path / ".config/systemd/user/read-aloud-server.service").exists()
        assert ["systemctl", "--user", "disable", "--now", "read-aloud-server.service"] in run.calls


class TestWindows:
    def test_registers_at_login_and_starts_now(self, tmp_path):
        registry, started = FakeRegistry(), []
        service.install(
            platform="win32", home=tmp_path, python=PYTHON, registry=registry,
            start=started.append, stop=lambda pid: False,
            env={"LOCALAPPDATA": str(tmp_path / "Local")},
        )
        log = tmp_path / "Local" / "read-aloud-server" / "server.log"
        pid = tmp_path / "Local" / "read-aloud-server" / "server.pid"
        assert started == [
            [PYTHON, "-m", "tts_server", "serve", "--log-file", str(log), "--pid-file", str(pid)]
        ]
        assert registry.values[service.WINDOWS_RUN_VALUE] == subprocess.list2cmdline(started[0])
        assert log.parent.is_dir()

    def test_reinstall_stops_an_earlier_instance_before_starting(self, tmp_path):
        registry, started, stopped = FakeRegistry(), [], []
        env = {"LOCALAPPDATA": str(tmp_path / "Local")}
        pid_file = service.windows_pid_path(env, tmp_path)
        pid_file.parent.mkdir(parents=True, exist_ok=True)
        pid_file.write_text("42424", encoding="utf-8")

        service.install(
            platform="win32", home=tmp_path, python=PYTHON, registry=registry,
            start=started.append, stop=lambda pid: stopped.append(pid) or True, env=env,
        )
        assert stopped == [42424]
        assert not pid_file.exists()
        assert len(started) == 1

    def test_uninstall_removes_it_and_stops_running_server(self, tmp_path):
        registry, stopped = FakeRegistry(), []
        env = {"LOCALAPPDATA": str(tmp_path / "Local")}
        service.install(
            platform="win32", home=tmp_path, python=PYTHON, registry=registry,
            start=lambda cmd: None, stop=lambda pid: False, env=env,
        )
        pid_file = service.windows_pid_path(env, tmp_path)
        pid_file.write_text("51515", encoding="utf-8")

        lines = service.uninstall(
            platform="win32", home=tmp_path, registry=registry,
            stop=lambda pid: stopped.append(pid) or True, env=env,
        )
        assert registry.values == {}
        assert stopped == [51515]
        assert not pid_file.exists()
        assert any("Stopped the running server" in line for line in lines)


def test_uninstall_with_nothing_installed_says_so(tmp_path):
    lines = service.uninstall(
        platform="win32", home=tmp_path, registry=FakeRegistry(),
        stop=lambda pid: False, env={"LOCALAPPDATA": str(tmp_path / "Local")},
    )
    assert lines == ["No login service was installed"]


class TestStatus:
    def test_reports_installed_and_running_on_each_os(self, tmp_path):
        env = {"LOCALAPPDATA": str(tmp_path / "Local"), "XDG_CONFIG_HOME": str(tmp_path / "cfg")}

        # macOS
        service.install(platform="darwin", home=tmp_path, python=PYTHON, run=Recorder(), uid=501)
        ok, lines = service.status(
            platform="darwin", home=tmp_path, env=env, probe=lambda h, p: (True, "kokoro")
        )
        assert ok is True
        assert any("installed" in line and "LaunchAgents" in line for line in lines)
        assert any("running on http://127.0.0.1:7860 (kokoro)" in line for line in lines)

        # Linux
        unit = service.systemd_path(tmp_path, env)
        unit.parent.mkdir(parents=True, exist_ok=True)
        unit.write_text("[Unit]\n", encoding="utf-8")
        ok, lines = service.status(
            platform="linux", home=tmp_path, env=env, probe=lambda h, p: (False, "connection refused")
        )
        assert ok is False
        assert any("installed" in line and "read-aloud-server.service" in line for line in lines)
        assert any("not running" in line for line in lines)
        assert any("journalctl --user -u read-aloud-server" in line for line in lines)

        # Windows
        registry = FakeRegistry()
        ok, lines = service.status(
            platform="win32", home=tmp_path, env=env, registry=registry,
            probe=lambda h, p: (False, "connection refused"),
        )
        assert ok is False
        assert any("Login service: not installed" in line for line in lines)

        registry.set(service.WINDOWS_RUN_VALUE, "pythonw.exe -m tts_server serve")
        ok, lines = service.status(
            platform="win32", home=tmp_path, env=env, registry=registry,
            probe=lambda h, p: (True, "kokoro"),
        )
        assert ok is True
        assert any("installed" in line and service.WINDOWS_RUN_VALUE in line for line in lines)

    def test_check_health_probes_real_http_endpoint(self):
        import http.server
        import json
        import threading

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = json.dumps({"status": "ok", "engine": "kokoro"}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            assert service.check_health("127.0.0.1", port) == (True, "kokoro")
        finally:
            server.shutdown()
            server.server_close()

        ok, detail = service.check_health("127.0.0.1", port, timeout=0.5)
        assert ok is False
        assert detail


class TestCommandLine:
    @pytest.mark.parametrize(
        "argv, command",
        [
            ([], "serve"),
            (["--port", "7861"], "serve"),
            (["serve"], "serve"),
            (["install-service"], "install-service"),
            (["uninstall-service"], "uninstall-service"),
            (["status"], "status"),
            (["status", "--port", "7861"], "status"),
        ],
    )
    def test_routes_each_command(self, argv, command, monkeypatch):
        seen = []
        for name in ("_serve", "_install", "_uninstall", "_status"):
            monkeypatch.setattr(cli, name, lambda args, name=name: seen.append(args) or 0)
        assert cli.main(argv) == 0
        assert seen[0].command == command
        if command in ("serve", "status"):
            assert seen[0].port == (7861 if "7861" in argv else 7860)
            assert seen[0].host == "127.0.0.1"

    def test_status_exit_code_reflects_server_health(self, monkeypatch, capsys):
        monkeypatch.setattr(service, "status", lambda host, port: (True, ["Server: running"]))
        assert cli.main(["status"]) == 0
        assert "Server: running" in capsys.readouterr().out

        monkeypatch.setattr(service, "status", lambda host, port: (False, ["Server: not running"]))
        assert cli.main(["status"]) == 1
        assert "Server: not running" in capsys.readouterr().out
