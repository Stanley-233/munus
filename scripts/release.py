"""Build native Munus release assets from the repository root."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts"
CHANNELS = ("win-x64", "linux-x64", "linux-arm64", "osx-arm64")


def run(*args):
    subprocess.run(args, cwd=ROOT, check=True)


def notes(version, preview):
    path = ROOT / "CHANGELOG.md"
    if not path.is_file():
        return ""
    text = path.read_text(encoding="utf-8")
    for heading in (["未发布"] if preview else [version, "未发布"]):
        match = re.search(r"^## " + re.escape(heading) + r"(?:[ \t]+— [^\n]+)?[ \t]*\n(.*?)(?=^## |\Z)", text, re.M | re.S)
        if match and match[1].strip():
            return match[1].strip() + "\n"
    return ""


def publish(project, stage, rid, version, *, self_contained=True):
    run("dotnet", "publish", project, "-c", "Release", "-r", rid, "--self-contained", str(self_contained).lower(),
        "-p:Version=" + version, "-o", stage)


def bundle_node(stage, rid):
    info = json.loads(subprocess.check_output(["node", "-p",
        "JSON.stringify([process.version,process.platform,process.arch,require('fs').realpathSync(process.execPath)])"]))
    version, platform, arch, binary = info
    expected = "v" + (ROOT / ".nvmrc").read_text().strip()
    native = {"darwin": "osx", "linux": "linux", "win32": "win"}[platform] + "-" + arch
    if native != rid or version != expected:
        raise SystemExit(f"Packaging {rid} requires Node {expected} on that platform (found {native} {version})")
    runtime = stage / "runtime"
    runtime.mkdir(exist_ok=True)
    binary = Path(binary)
    shutil.copy2(binary, runtime / binary.name)
    licenses = [binary.parent / "LICENSE", binary.parent.parent / "LICENSE",
                binary.parent.parent / "share/doc/node/LICENSE"]
    for license_file in licenses:
        if license_file.is_file():
            shutil.copyfile(license_file, runtime / "LICENSE")
            break
    else:
        with urlopen(f"https://raw.githubusercontent.com/nodejs/node/{version}/LICENSE", timeout=30) as source:
            (runtime / "LICENSE").write_bytes(source.read())


def pack_desktop(rid, version, stage, dest, release_notes):
    bundle_node(stage, rid)
    feed = OUT / "feeds" / rid
    feed.mkdir(parents=True, exist_ok=True)
    note_file = stage.parent / "release-notes.md"
    note_args = []
    if release_notes:
        note_file.write_text(release_notes, encoding="utf-8")
        note_args = ["--releaseNotes", note_file]
    windows = rid.startswith("win-")
    mac = rid.startswith("osx-")
    icon = "munus.ico" if windows else "munus.icns" if mac else "munus.png"
    extra = ["--noPortable", "--framework", "webview2"] if windows else ["--noPortable", "--bundleId", "org.munus.desktop"] if mac else []
    run("dotnet", "vpk", "pack", "--packId", "Munus.Desktop", "--packTitle", "Munus",
        "--packVersion", version, "--channel", rid, "--runtime", rid, "--packDir", stage,
        "--mainExe", "Munus.Desktop.exe" if windows else "Munus.Desktop", "--icon", ROOT / "apps/Munus.Desktop" / icon,
        "--outputDir", feed, "--skip-updates", "--yes", *note_args, *extra)
    index = f"releases.{rid}.json"
    manifest = json.loads((feed / index).read_text(encoding="utf-8-sig"))
    assets = [a for a in manifest["Assets"] if a["Version"] == version]
    if not any(a["Type"] == "Full" for a in assets):
        raise SystemExit(f"Velopack did not produce a full package for {rid}")
    # Each GitHub Release serves only its own packages; earlier feeds stay with their tags.
    for asset in assets:
        name = asset["FileName"]
        shutil.copy2(feed / name, dest / name)
    (dest / index).write_text(json.dumps({"Assets": assets}, indent=2), encoding="utf-8")
    pattern = "*-Setup.exe" if windows else "*.pkg" if mac else "*.AppImage"
    installer, = feed.glob(pattern)
    shutil.copy2(installer, dest / f"Munus-Desktop-{version}-{rid}{installer.suffix}")


def server(rid, version, stage, dest, *, fdd):
    stage = stage / ("server-fdd" if fdd else "server")
    publish("server/Munus.Server", stage, rid, version, self_contained=not fdd)
    name = f"Munus-Server-{version}-{rid}" + ("-fdd" if fdd else "")
    if rid.startswith("win-"):
        shutil.make_archive(str(dest / name), "zip", stage)
    else:
        def executable_mode(member):
            if Path(member.name).name in {"Munus.Server", "createdump"}:
                member.mode |= 0o111
            return member

        with tarfile.open(dest / (name + ".tar.gz"), "w:gz") as archive:
            archive.add(stage, arcname=name, filter=executable_mode)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product", choices=["desktop", "server", "all", "notes"])
    parser.add_argument("version")
    parser.add_argument("--rid", choices=CHANNELS)
    parser.add_argument("--preview", action="store_true", help="use the unreleased changelog for a local build")
    parser.add_argument("--fdd", action="store_true", help="build a framework-dependent server package")
    args = parser.parse_args()
    if args.fdd and args.product != "server":
        parser.error("--fdd is only valid for the server")
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", args.version):
        parser.error("Expected a stable X.Y.Z version")
    if args.product == "notes":
        sys.stdout.reconfigure(encoding="utf-8")
        print(notes(args.version, args.preview), end="")
        return
    if not args.rid:
        parser.error("--rid is required when building a package")
    dest = OUT / "release" / args.version / args.rid
    stage = OUT / "stage" / args.version / args.rid
    dest.mkdir(parents=True, exist_ok=True)
    if args.product == "server":
        server(args.rid, args.version, stage, dest, fdd=args.fdd)
        return

    publish("apps/Munus.Desktop", stage / "desktop", args.rid, args.version)
    desktop_args = (args.rid, args.version, stage / "desktop", dest, notes(args.version, args.preview))
    if args.product == "desktop":
        pack_desktop(*desktop_args)
        return

    # The projects share MSBuild outputs. Only overlap Velopack with the server publishes.
    with ThreadPoolExecutor(max_workers=1) as pool:
        desktop = pool.submit(pack_desktop, *desktop_args)
        server(args.rid, args.version, stage, dest, fdd=False)
        server(args.rid, args.version, stage, dest, fdd=True)
        desktop.result()


if __name__ == "__main__":
    main()
