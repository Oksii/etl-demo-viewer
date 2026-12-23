#!/usr/bin/env python3
"""Splits a pak of command maps into one per map: levelshots.py <pk3> <viewer folder>

Leaves <viewer folder>/levelshots/<map>.pk3 and index.json, the list of maps.
"""
import json
import os
import re
import sys
import zipfile

source, out = sys.argv[1:3]
folder = os.path.join(out, "levelshots")
os.makedirs(folder, exist_ok=True)
maps = {}
with zipfile.ZipFile(source) as pak:
    for entry in pak.infolist():
        name = re.fullmatch(r"levelshots/([\w.+-]+?)(_\d+)?_cc\.tga", entry.filename)
        if name:
            maps.setdefault(name[1], []).append((entry.filename, pak.read(entry)))
for name, files in maps.items():
    with zipfile.ZipFile(f"{folder}/{name}.pk3", "w") as pak:
        for path, data in files:
            pak.writestr(zipfile.ZipInfo(path, (2020, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)
with open(f"{folder}/index.json", "w") as f:
    json.dump(sorted(maps), f)
