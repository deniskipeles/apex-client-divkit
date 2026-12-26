"""`xcrun simctl` wrapper: simulator discovery, app install and the artifacts the harness keeps.

Everything here shells out to the Xcode toolchain, so it only runs on macOS. The functions are
kept thin and raise `SimctlError` with the command's own stderr, which is what a CI failure
needs to be actionable.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Optional


class SimctlError(RuntimeError):
    pass


def _run(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    process = subprocess.run(
        ["xcrun", "simctl", *args],
        capture_output=True,
        text=True,
    )
    if check and process.returncode != 0:
        raise SimctlError(f"xcrun simctl {' '.join(args)} failed: {process.stderr.strip() or process.stdout.strip()}")
    return process


@dataclass
class Device:
    udid: str
    name: str
    state: str
    runtime: str = ""

    @property
    def booted(self) -> bool:
        return self.state.lower() == "booted"


def list_devices() -> list[Device]:
    process = _run("list", "devices", "--json")
    payload = json.loads(process.stdout or "{}")
    devices: list[Device] = []
    for runtime, entries in (payload.get("devices") or {}).items():
        for entry in entries:
            if not entry.get("isAvailable", True):
                continue
            devices.append(
                Device(
                    udid=entry.get("udid", ""),
                    name=entry.get("name", ""),
                    state=entry.get("state", ""),
                    runtime=runtime,
                )
            )
    return devices


def resolve_device(name: Optional[str] = None, udid: Optional[str] = None) -> Device:
    """Finds the requested simulator, preferring a booted one."""
    devices = list_devices()
    if udid:
        for device in devices:
            if device.udid == udid:
                return device
        raise SimctlError(f"no simulator with udid {udid}")
    if name:
        matching = [device for device in devices if device.name == name]
        if not matching:
            raise SimctlError(f"no simulator named {name}")
        return next((device for device in matching if device.booted), matching[0])
    booted = [device for device in devices if device.booted]
    if booted:
        return booted[0]
    if devices:
        return devices[0]
    raise SimctlError("no iOS simulators are installed; install a runtime with `xcodebuild -downloadPlatform iOS`")


def set_appearance(device: Device, appearance: str = "light") -> None:
    """Pin the simulator's light/dark appearance.

    The parity gallery compares an iOS frame with an Android one, so a simulator left in dark
    mode would photograph a different shell than the emulator's light one.
    """
    _run("ui", device.udid, "appearance", appearance, check=False)


def boot(device: Device) -> Device:
    if not device.booted:
        _run("boot", device.udid, check=False)
        _run("bootstatus", device.udid, "-b")
        device.state = "Booted"
    set_appearance(device, "light")
    return device


def install(device: Device, app: Path) -> None:
    if not app.exists():
        raise SimctlError(f"app bundle not found: {app}")
    _run("install", device.udid, str(app))


def uninstall(device: Device, bundle_id: str) -> None:
    _run("uninstall", device.udid, bundle_id, check=False)


def launch(device: Device, bundle_id: str, console: bool = False) -> subprocess.CompletedProcess[str]:
    args = ["launch", device.udid, bundle_id]
    if console:
        args.append("--console-pty")
    return _run(*args, check=False)


def terminate(device: Device, bundle_id: str) -> None:
    _run("terminate", device.udid, bundle_id, check=False)


def screenshot(device: Device, target: Path) -> Optional[Path]:
    target.parent.mkdir(parents=True, exist_ok=True)
    process = _run("io", device.udid, "screenshot", str(target), check=False)
    return target if process.returncode == 0 and target.exists() else None


def log_show(device: Device, predicate: str, target: Path, last: str = "10m") -> Optional[Path]:
    """Writes the device's recent log for the app into the artifacts directory."""
    target.parent.mkdir(parents=True, exist_ok=True)
    process = subprocess.run(
        ["xcrun", "simctl", "spawn", device.udid, "log", "show", "--last", last, "--predicate", predicate],
        capture_output=True,
        text=True,
    )
    if process.returncode != 0 and not process.stdout:
        return None
    target.write_text(process.stdout + process.stderr, encoding="utf-8")
    return target


def spawn_log(device: Device, predicate: str, target: Path) -> Optional[subprocess.Popen[str]]:
    """Streams the app's log to a file for post-mortem reading."""
    target.parent.mkdir(parents=True, exist_ok=True)
    handle = target.open("w", encoding="utf-8")
    try:
        return subprocess.Popen(
            ["xcrun", "simctl", "spawn", device.udid, "log", "stream", "--style", "compact", "--predicate", predicate],
            stdout=handle,
            stderr=subprocess.STDOUT,
            text=True,
        )
    except FileNotFoundError:  # pragma: no cover - macOS only
        handle.close()
        return None


def require_tools() -> None:
    for tool in ("xcrun", "xcodebuild"):
        if shutil.which(tool) is None:
            raise SimctlError(f"{tool} is not on PATH; run the harness on macOS with Xcode installed")
