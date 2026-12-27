"""Smoke-test the actual server archive and the desktop's bundled DSH runtime."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from release import OUT


@contextmanager
def child(command, env, **options):
    proc = subprocess.Popen(command, env={**os.environ, **env}, **options)
    try:
        yield proc
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def check_server(rid, version, tmp, *, fdd):
    suffix = "-fdd" if fdd else ""
    extension = ".zip" if rid.startswith("win-") else ".tar.gz"
    archive = OUT / "release" / version / rid / f"Munus-Server-{version}-{rid}{suffix}{extension}"
    unpack = tmp / "server"
    shutil.unpack_archive(archive, unpack)
    name = "Munus.Server.exe" if rid.startswith("win-") else "Munus.Server"
    exe, = unpack.rglob(name)
    config = json.loads((exe.parent / "Munus.Server.runtimeconfig.json").read_text(encoding="utf-8"))
    if ("frameworks" in config["runtimeOptions"]) != fdd:
        raise RuntimeError(f"Unexpected runtime packaging in {archive.name}")
    command = ["dotnet", "Munus.Server.dll"] if fdd else [exe]
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    data = tmp / "data"
    with child(command, {"ASPNETCORE_URLS": origin, "Munus__DataDirectory": str(data)}, cwd=exe.parent) as proc:
        for _ in range(120):
            try:
                with urlopen(origin + "/api/health", timeout=2) as response:
                    if json.load(response).get("status") == "ok" and (data / "munus.db").is_file():
                        return
            except URLError:
                pass
            if proc.poll() is not None:
                break
            time.sleep(0.25)
        raise RuntimeError(f"Packaged server health check failed ({proc.poll()})")


def check_client_modules(ready):
    def fetch(path):
        request = Request(ready["origin"] + "/" + path.lstrip("/"),
                          headers={"x-munus-dsh-secret": ready["secret"]})
        return urlopen(request, timeout=10)

    with fetch("_munus/boot-injections") as response:
        injections = json.load(response)["injections"]
    boot = next((row["value"] for row in injections if row.get("name") == "__DSH_BOOT__"), None)
    if not boot or not boot["batches"] or not any(row["id"] == "munus-workbench-brand" for row in boot["entries"]):
        raise RuntimeError("Bundled DSH did not register the Munus client")
    # Client bundles are served on demand. Startup alone won't catch missing plugin files.
    for batch in boot["batches"]:
        with fetch(batch["url"]) as response:
            if "javascript" not in response.headers.get_content_type() or not response.read():
                raise RuntimeError(f"Invalid DSH client script: {batch['url']}")
    print(f"Verified {len(boot['entries'])} DSH client modules in {len(boot['batches'])} batches")


def check_desktop(rid, version, tmp):
    stage = OUT / "stage" / version / rid / "desktop"
    node = stage / "runtime" / ("node.exe" if rid.startswith("win-") else "node")
    bridge = stage / "dsh-host/scripts/dsh-host-bridge.mjs"
    # Start outside the checkout so module discovery exercises the distribution.
    with (tmp / "boot.log").open("w", encoding="utf-8") as log, child(
        [node, bridge], {"MUNUS_DSH_HOME": str(tmp / "dsh")}, cwd=tmp, stdout=log,
    ) as proc:
        for _ in range(180):
            for line in (tmp / "boot.log").read_text(encoding="utf-8", errors="replace").splitlines():
                if line.startswith("MUNUS_DSH_HOST_READY:"):
                    check_client_modules(json.loads(line.split(":", 1)[1]))
                    return
            if proc.poll() is not None:
                break
            time.sleep(0.25)
        raise RuntimeError(f"Bundled DSH startup failed ({proc.poll()})")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rid")
    parser.add_argument("version")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        check_server(args.rid, args.version, Path(directory) / "standalone", fdd=False)
        check_server(args.rid, args.version, Path(directory) / "fdd", fdd=True)
        check_desktop(args.rid, args.version, Path(directory))
