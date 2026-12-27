#!/usr/bin/env python3
"""Collects a build into the folder a website serves: pack.py <build folder> <out folder> [version]

The interface has to be built before (ui/dist). The mod's own files (menus, HUD
graphics, scripts) go in a pak, as ET: Legacy's release has them. Dates are fixed,
so the same files give the same pak.
"""
import json
import os
import shutil
import sys
import zipfile

build, out = sys.argv[1:3]
version = sys.argv[3] if len(sys.argv) > 3 else "dev"
here = os.path.dirname(os.path.abspath(__file__))
SKIP = {"ui", "filler"} | ({"index.html", "page.js"} if version != "dev" else set())

shutil.copytree(here, out, dirs_exist_ok=True, ignore=lambda folder, names: [n for n in names if n.startswith("Dockerfile") or n.endswith((".py", ".md", ".mjs")) or n in SKIP])
shutil.copytree(f"{here}/ui/dist", out, dirs_exist_ok=True)
os.makedirs(f"{out}/engine/legacy", exist_ok=True)
for name in ("etl.js", "etl.wasm"):
    shutil.copy(f"{build}/{name}", f"{out}/engine/{name}")
for name in ("cgame", "ui", "tvgame"):
    shutil.copy(f"{build}/legacy/{name}.mp.wasm32.so", f"{out}/engine/legacy/")


def add(pak, path, name):
    with open(path, "rb") as f:
        pak.writestr(zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0)), f.read(), zipfile.ZIP_DEFLATED)


with zipfile.ZipFile(f"{out}/engine/legacy/etjs_legacy_assets.pk3", "w") as pak:
    source = os.path.join(here, "..", "etmain")
    for folder, folders, files in os.walk(source):
        if folder == source:
            folders.remove("changelogs")
        folders.sort()
        for file in sorted(files):
            path = os.path.join(folder, file)
            add(pak, path, os.path.relpath(path, source))
    generated = f"{build}/etmain/ui/version_generated.h"
    if os.path.exists(generated):
        add(pak, generated, "ui/version_generated.h")

with open(f"{out}/version.json", "w") as f:
    json.dump({"version": version}, f)
