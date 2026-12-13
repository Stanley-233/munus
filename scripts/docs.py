"""Prepare the static Munus manual from the latest release and an isolated server."""
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
PUBLIC = DOCS / "public"
REPO = "Stanley-233/munus"


def export_api():
    project = ROOT / "server/Munus.Server"
    subprocess.run(["dotnet", "build", project, "-c", "Release", "--nologo"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory() as data:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        env = {**os.environ, "DOTNET_ENVIRONMENT": "Development", "ASPNETCORE_ENVIRONMENT": "Development",
               "ASPNETCORE_URLS": origin, "Munus__DataDirectory": data, "Logging__LogLevel__Default": "Error"}
        proc = subprocess.Popen(["dotnet", project / "bin/Release/net10.0/Munus.Server.dll"],
                                cwd=data, env=env)
        try:
            for _ in range(120):
                if proc.poll() is not None:
                    raise RuntimeError("Docs server exited during startup")
                try:
                    with urlopen(origin + "/api/health", timeout=2) as response:
                        if json.load(response)["status"] == "ok":
                            break
                except URLError:
                    time.sleep(.25)
            else:
                raise RuntimeError("Docs server did not become ready")
            with urlopen(origin + "/openapi/v1.json", timeout=30) as response:
                spec = json.load(response)
            if "/api/v1/auth/login" not in spec["paths"]:
                raise ValueError("Missing authentication routes")
            spec["servers"] = [{"url": "http://127.0.0.1:5073", "description": "本机开发服务"}]
            (PUBLIC / "openapi.json").write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
            with urlopen(origin + "/scalar/scalar.js", timeout=30) as response:
                (PUBLIC / "scalar.js").write_bytes(response.read())
            print(f"Exported {len(spec['paths'])} API paths")
        finally:
            proc.terminate()
            try:
                proc.wait(10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def downloads():
    release = json.loads(subprocess.check_output(
        ["gh", "release", "view", "--repo", REPO, "--json", "tagName,assets,url"]))
    tag = release["tagName"]
    if not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError(f"Unexpected release tag: {tag}")
    assets = {item["name"]: item["url"] for item in release["assets"] if item["state"] == "uploaded"}
    platforms = [("Windows · x64", "win-x64", "exe"), ("macOS · Apple 芯片", "osx-arm64", "pkg"),
                 ("macOS · Intel", "osx-x64", "pkg"), ("Linux · x64", "linux-x64", "AppImage"),
                 ("Linux · ARM64", "linux-arm64", "AppImage")]
    heading = f'当前稳定版 [{tag}]({release["url"]})'
    desktop_rows = [heading, "", "| 系统与架构 | 桌面端 |", "| --- | --- |"]
    server_rows = [heading, "", "| 系统与架构 | 自包含 | 精简版 |", "| --- | --- | --- |"]
    for label, rid, ext in platforms:
        suffix = "zip" if rid.startswith("win") else "tar.gz"
        base = f"Munus-Server-{tag[1:]}-{rid}"
        desktop = f"Munus-Desktop-{tag[1:]}-{rid}.{ext}"
        fdd = assets.get(f"{base}-fdd.{suffix}")
        lite = f"[FDD · {suffix}]({fdd})" if fdd else "—"
        desktop_rows.append(f"| {label} | [下载 {ext}]({assets[desktop]}) |")
        server_rows.append(f"| {label} | [{suffix}]({assets[base + '.' + suffix]}) | {lite} |")
    for name, rows in [("_downloads", desktop_rows), ("_server-downloads", server_rows)]:
        (DOCS / f"{name}.md").write_text("\n".join(rows) + "\n", encoding="utf-8")


if __name__ == "__main__":
    PUBLIC.mkdir(exist_ok=True)
    shutil.copyfile(ROOT / "apps/desktop-web/public/munus.svg", PUBLIC / "munus.svg")
    downloads()
    export_api()
