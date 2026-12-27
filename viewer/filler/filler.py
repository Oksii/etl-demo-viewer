#!/usr/bin/env python3
"""Makes one pak of what maps take from other maps' paks: filler.py <viewer folder> <config>

Some maps use textures, models and sounds that are in another map's pak only. Players had
those maps too; the viewer loads a map's own pak alone. This finds what each map on the list
leaves out, looks for it in the other paks on the list, and puts just that in a pak.

<config> is a file or a URL: config.yml says what is in it.

Leaves <viewer folder>/filler/filler.pk3 and index.json, the maps that need it. The viewer loads
it for those, below all other paks. It has nothing of the game's own paks.
"""
import collections
import concurrent.futures
import functools
import io
import json
import os
import re
import struct
import sys
import time
import urllib.request
import zipfile

import yaml

GAME = ("pak0", "pak1", "pak2")
PICTURES, SOUNDS, MODELS = (".tga", ".jpg"), (".wav", ".ogg"), (".md3", ".mdc")
SHADERS = "scripts/filler.shader"
TEXTS = re.compile(r"scripts/[^/]+\.shader|sound/(scripts|maps)/.*|.*\.skin")
MAPS = re.compile(r"maps/[^/]+\.(bsp|script)")
BLOCK = 64 * 1024
NEAR = 8  # blocks: to download those between is faster than to ask again
NOT_DRAWN = 0x80  # SURF_NODRAW


def norm(name):
    """As the engine compares names: it skips a slash at the start."""
    return re.sub(r"/+", "/", name.replace("\\", "/")).strip().lower().removeprefix("/")


def stem(name):
    """Without what the engine tries others for. Not .blend: that is part of a name."""
    return re.sub(r"\.(tga|jpe?g|png|wav|ogg|md3|mdc|mds|mdm|mdx|skin)$", "", name)


def fetch(url, start=None, end=None):
    """All of a file, or a part. Without a start, its last bytes. Gives the whole size too."""
    headers = {"User-Agent": "etl-demo-viewer"}
    if end is not None:
        headers["Range"] = f"bytes=-{end}" if start is None else f"bytes={start}-{end - 1}"
    for wait in (1, 5, 15, None):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as answer:
                if answer.status == 206:
                    return answer.read(), int(answer.headers["Content-Range"].split("/")[1])
                # a small file may come whole
                if end is not None and (start or int(answer.headers.get("Content-Length") or end + 1) > end):
                    raise SystemExit(f"{url}: the server gives no parts of files")
                data = answer.read()
                return data, len(data)
        except OSError as error:
            if wait is None or getattr(error, "code", 0) in (401, 403, 404):
                raise SystemExit(f"{url}: {error}")
            time.sleep(wait)


class Remote(io.RawIOBase):
    """A file on a server, of which only the parts that are read are downloaded."""

    def __init__(self, url):
        self.url, self.at = url, 0
        data, self.size = fetch(url, end=4 * BLOCK)
        self.blocks = {}
        first = self.size - len(data)
        for block in range((first + BLOCK - 1) // BLOCK, (self.size - 1) // BLOCK + 1):
            self.blocks[block] = data[block * BLOCK - first:(block + 1) * BLOCK - first]
        self.loaded = len(data)

    def want(self, *parts):
        """Downloads what is not there yet of [(start, end)]. What is close together comes in one go."""
        runs = []
        for block in sorted({b for start, end in parts for b in range(start // BLOCK, (min(end, self.size) - 1) // BLOCK + 1)} - self.blocks.keys()):
            if runs and block - runs[-1][1] <= NEAR:
                runs[-1][1] = block
            else:
                runs.append([block, block])
        for first, last in runs:
            data, _ = fetch(self.url, first * BLOCK, min((last + 1) * BLOCK, self.size))
            self.loaded += len(data)
            for block in range(first, last + 1):
                self.blocks[block] = data[(block - first) * BLOCK:(block - first + 1) * BLOCK]

    def readinto(self, buffer):
        start, end = self.at, max(self.at, min(self.at + len(buffer), self.size))
        if start < end:
            self.want((start, end))
        while self.at < end:  # all of it at once: zipfile takes less for the end
            block, offset = divmod(self.at, BLOCK)
            part = self.blocks[block][offset:offset + end - self.at]
            buffer[self.at - start:self.at - start + len(part)] = part
            self.at += len(part)
        return end - start

    def seek(self, offset, whence=io.SEEK_SET):
        self.at = offset + (0, self.at, self.size)[whence]
        return self.at

    def tell(self):
        return self.at

    def readable(self):
        return True

    def seekable(self):
        return True


class Pak:
    def __init__(self, where, name=None):
        self.name = name or os.path.basename(where)[:-4]
        self.file = Remote(where) if "://" in where else open(where, "rb")
        self.zip = zipfile.ZipFile(self.file)
        self.size = self.file.size if isinstance(self.file, Remote) else os.path.getsize(where)
        self.files = {}
        for info in self.zip.infolist():
            if info.file_size:  # an empty file counts as none
                self.files.setdefault(norm(info.filename), info)

    def want(self, names):
        """Downloads files that are about to be read."""
        if isinstance(self.file, Remote):
            infos = [self.files[name] for name in names]
            self.file.want(*((info.header_offset, info.header_offset + info.compress_size + 1024) for info in infos))

    def read(self, name):
        self.want([name])
        return self.zip.read(self.files[name])

    def text(self, name):
        return self.read(name).decode("latin-1")

    @functools.cached_property
    def shaders(self):
        """{file: {shader: its body}}"""
        return {name: shaders_in(self.text(name)) for name in self.files if re.fullmatch(r"scripts/[^/]+\.shader", name)}

    @functools.cached_property
    def all_shaders(self):
        return {shader: body for shaders in self.shaders.values() for shader, body in shaders.items()}

    def content(self, name):
        return self.files[name].CRC


class Filler:
    """The pak that is being made, to look at as at any other."""
    name = "filler"

    def __init__(self):
        self.files = {}  # name: (pak, its name there)
        self.bodies = {}  # shader: (pak, its body)

    @property
    def shaders(self):
        return {SHADERS: {name: body for name, (_, body) in self.bodies.items()}}

    def read(self, name):
        pak, source = self.files[name]
        return pak.read(source)

    text = Pak.text

    def content(self, name):
        pak, source = self.files[name]
        return pak.content(source)

    def write(self, path):
        def put(pak, name, data):
            pak.writestr(zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)

        sources = [(name, pak.name, source) for name, (pak, source) in self.files.items()]
        sources += [(f"{name} (shader)", pak.name, name) for name, (pak, _) in self.bodies.items()]
        with zipfile.ZipFile(path, "w") as pak:
            put(pak, "filler.txt", "What maps take from other maps' paks, and the pak each is from.\n\n" + "".join(
                f"{name}: {source_pak}{'' if name.startswith(source) else f', {source}'}\n" for name, source_pak, source in sorted(sources)))
            put(pak, SHADERS, "\n".join(written(name, body) for name, (_, body) in sorted(self.bodies.items())))
            for name in sorted(self.files):
                put(pak, name, self.read(name))


class Loaded:
    """Paks as the engine has them, the most important first."""

    def __init__(self, paks):
        self.paks = paks

    def pak_with(self, name):
        return next((pak for pak in self.paks if name in pak.files), None)

    def find(self, name, endings):
        """(pak, name) of the first ending there is, whatever pak it is in."""
        for ending in endings:
            pak = self.pak_with(stem(name) + ending)
            if pak:
                return pak, stem(name) + ending
        return None

    @functools.cached_property
    def shaders(self):
        """{shader: its body}. Of two shaders with a name, that of the least important pak counts."""
        files = {}
        for pak in self.paks:
            for file in pak.shaders:
                files.setdefault(file, pak)
        out = {}
        for file, pak in reversed(files.items()):
            for name, body in pak.shaders[file].items():
                out.setdefault(name, body)
        return out


TOKEN = re.compile(r'(//[^\n]*|/\*.*?\*/)|"([^"\n]*)"?|(\n|[{}]|[^\s"{}]+)', re.S)


def tokens(text):
    """The words of a script, its braces and the ends of its lines."""
    for match in TOKEN.finditer(text):
        if match[1] is None:
            yield match[3] if match[2] is None else match[2]
        elif "\n" in match[1]:
            yield "\n"


def shaders_in(text):
    out, depth, name, body = {}, 0, None, []
    for token in tokens(text):
        if token == "{":
            depth += 1
            if depth == 1:
                body = []
                continue
        elif token == "}":
            depth -= 1
            if depth <= 0:
                if name:
                    out.setdefault(norm(name), body)
                depth, name = 0, None
                continue
        if depth:
            body.append(token)
        elif token != "\n":
            name = token
    return out


def lines_of(body):
    """[[word, ...]], a brace being a line of its own. Without empty lines, so two bodies can be compared."""
    out, line = [], []
    for token in [*body, "\n"]:
        if token in ("\n", "{", "}"):
            if line:
                out.append(line)
            line = []
            if token != "\n":
                out.append([token])
        else:
            line.append(token)
    return out


def written(name, body):
    out, depth = [name, "{"], 1
    for line in lines_of(body):
        depth -= line == ["}"]
        out.append("\t" * depth + " ".join(f'"{word}"' if not word or re.search(r"\s", word) else word for word in line))
        depth += line == ["{"]
    return "\n".join([*out, "}", ""])


def asked_by(name, body):
    """What a shader asks for: [(kind, name)]"""
    out = []
    for key, *rest in lines_of(body):
        key = key.lower()
        if not rest:
            continue
        if key in ("map", "clampmap", "map16", "map32", "mapcomp", "mapnocomp", "lightmap"):
            out.append(("picture", rest[0]))
        elif key in ("animmap", "animmapcomp", "animmapnocomp"):
            out += [("picture", picture) for picture in rest[1:]]
        elif key in ("implicitmap", "implicitmask", "implicitblend"):
            out.append(("picture", name if rest[0] == "-" else rest[0]))
        elif key == "skyparms":
            boxes = [box for box in (rest[0], *rest[2:3]) if box != "-"]
            out += [("picture", f"{box}_{side}.tga") for box in boxes for side in ("rt", "bk", "lf", "ft", "up", "dn")]
        elif key == "sunshader":
            out.append(("texture", rest[0]))
    return [(kind, norm(asked)) for kind, asked in out if asked[:1] not in ("$", "*", "-", "")]


def bsp_asks_for(bsp):
    """The textures of what is drawn, and the entities."""
    def lump(number):
        return struct.unpack_from("<2i", bsp, 8 + 8 * number)

    def name_at(offset):
        return norm(bsp[offset:offset + 64].split(b"\0")[0].decode("latin-1"))

    start, size = lump(1)
    shaders = [(name_at(at), *struct.unpack_from("<i", bsp, at + 64)) for at in range(start, start + size, 72)]
    start, size = lump(13)
    drawn = {struct.unpack_from("<i", bsp, at)[0] for at in range(start, start + size, 104)}
    start, size = lump(12)
    fogs = {name_at(at) for at in range(start, start + size, 72)}
    start, size = lump(0)
    entities = [{key.lower(): value for key, value in re.findall(r'"([^"]*)"\s+"([^"]*)"', block)}
                for block in re.findall(r"\{(.*?)\}", bsp[start:start + size].decode("latin-1"), re.S)]
    return sorted({shaders[i][0] for i in drawn if 0 <= i < len(shaders) and not shaders[i][1] & NOT_DRAWN} | fogs), entities


def model_asks_for(data):
    """The textures of a .md3 or .mdc"""
    out = []
    if data[:4] not in (b"IDP3", b"IDPC"):
        return out
    first, count_at, at_at, end_at = (100, 76, 92, 104) if data[:4] == b"IDP3" else (104, 80, 96, 120)
    surfaces, = struct.unpack_from("<i", data, 84)
    surface, = struct.unpack_from("<i", data, first)
    for _ in range(surfaces):
        count, at, end = (struct.unpack_from("<i", data, surface + field)[0] for field in (count_at, at_at, end_at))
        for i in range(count):
            offset = surface + at + 68 * i
            out.append(norm(data[offset:offset + 64].split(b"\0")[0].decode("latin-1")))
        surface += end
    return out


def sounds_in(text):
    """{sound script: [files]}"""
    out, name, depth, wanted = {}, None, 0, False
    for token in tokens(text):
        if token == "\n":
            continue
        if token in "{}":
            depth = max(0, depth + (1 if token == "{" else -1))
        elif not depth:
            name = norm(token)
            out.setdefault(name, [])
        elif wanted:
            out[name].append(norm(token))
            wanted = False
        else:
            wanted = token.lower() in ("sound", "streaming")
    return out


class Map:
    """What a map asks for and none of its paks has: missing, {(kind, name)}"""

    def __init__(self, name, loaded):
        self.name, self.loaded, self.missing, self.textures = name, loaded, set(), set()
        self.scripts = {}
        names = loaded.pak_with("sound/scripts/filelist.txt").text("sound/scripts/filelist.txt").split()
        for file in [f"sound/scripts/{norm(script)}" for script in names] + [f"sound/scripts/{name}.sounds"]:
            for script, sounds in sounds_in(self.text(file)).items():
                self.scripts.setdefault(script, sounds)
        textures, entities = bsp_asks_for(loaded.pak_with(f"maps/{name}.bsp").read(f"maps/{name}.bsp"))
        for texture in textures:
            self.texture(texture)
        for entity in entities:
            self.entity(entity)
        self.script(self.text(f"maps/{name}.script"))
        for sound in re.findall(r'^\s*"?noise"?\s+"?([^"\s]+)', self.text(f"sound/maps/{name}.sps"), re.M | re.I):
            self.sound(sound)

    def text(self, name):
        pak = self.loaded.pak_with(name)
        return pak.text(name) if pak else ""

    def texture(self, name):
        """A shader of that name, or else a picture."""
        name = stem(norm(name))
        if not name or name[0] in "*$" or name == "noshader" or name in self.textures:
            return
        self.textures.add(name)
        body = self.loaded.shaders.get(name)
        if body is None:
            if not self.loaded.find(name, PICTURES):
                self.missing.add(("texture", name))
            return
        for kind, asked in asked_by(name, body):
            if kind == "texture":
                self.texture(asked)
            elif not self.loaded.find(asked, PICTURES):
                self.missing.add(("picture", stem(asked)))

    def sound(self, name):
        name = norm(name)
        for file in self.scripts.get(name, [name]):
            # a name without a folder is a sound script. There is none, or a material was meant
            if "/" in file and not self.loaded.find(file, SOUNDS):
                self.missing.add(("sound", file))

    def skin(self, name):
        name = norm(name)
        if not name.endswith(".skin"):
            self.texture(name)  # one for all of the model
        elif not self.loaded.pak_with(name):
            self.missing.add(("skin", name))
        else:
            for surface, _, texture in (line.partition(",") for line in self.text(name).splitlines()):
                if texture.strip() and not surface.lower().startswith(("tag_", "md3_")):
                    self.texture(texture.strip().strip('"'))

    def model(self, name, has_skin=False):
        name = norm(name)
        if not name or name[0] == "*":
            return
        found = self.loaded.find(name, MODELS) if name.endswith(MODELS) else self.loaded.pak_with(name) and (self.loaded.pak_with(name), name)
        if not found:
            self.missing.add(("model", name))
        elif not has_skin:
            for texture in model_asks_for(found[0].read(found[1])):
                self.texture(texture)

    def entity(self, entity):
        if entity.get("classname", "").lower() in ("misc_model", "light", "lightjunior", "func_group", "info_null"):
            return  # the compiler's
        for key, value in entity.items():
            if key in ("model", "model2") and "." in value:
                self.model(value, key == "model" and "skin" in entity)
            elif key == "skin":
                self.skin(value)
            elif key in ("noise", "noise1", "noise2", "sound", "startsound", "endsound", "locked", "music", "ambient") and value.strip():
                if not value.isdigit() and value.lower() != "nosound":
                    self.sound(value.split()[0] if key in ("noise", "music") else value)
            elif key == "shader" or key.startswith("custom") and key.endswith("image"):
                self.texture(value)

    def script(self, text):
        entity, creates = None, False
        for command, *rest in lines_of(tokens(text)):
            command = command.lower()
            if entity is not None:
                if command == "}":
                    self.entity(entity)
                    entity = None
                elif rest:
                    entity[command] = rest[0]
            elif command == "{" and creates:
                entity = {}
            elif rest and command in ("playsound", "mu_start", "mu_play", "mu_queue"):
                self.sound(rest[0])
            elif rest and command == "changemodel":
                self.model(rest[0])
            elif len(rest) > 1 and command == "remapshader":
                self.texture(rest[1])
            creates = command in ("create", "set")


def family(name):
    """bremen_b2 and bremen_b3 are bremen: versions of a map."""
    return re.match(r"[a-z]*", re.sub(r"^(sw|te|mp|et|tc)_", "", name.lower()))[0]


class Maker:
    def __init__(self, game, maps, own, rewrites):
        self.maps, self.rewrites, self.filler = maps, rewrites, Filler()
        self.clashes = set()
        self.loaded = {}  # (map, its pak): all that the viewer loads for it
        for pak in maps:
            # legacy's own first, then the last by name
            paks = [own, *sorted([*game, pak], key=lambda p: p.name.lower(), reverse=True)]
            for file in pak.files:
                name = re.fullmatch(r"maps/([^/]+)\.bsp", file)
                if name:
                    self.loaded[name[1], pak] = paks

    def look(self, map_, filled):
        return Map(map_[0], Loaded(self.loaded[map_] + ([self.filler] if filled else []))).missing

    def places(self, kind, name, loaded):
        """[(pak, name there or None for a shader, what is in it)] of all that have it complete"""
        out = []
        for pak in self.maps:
            body = pak.all_shaders.get(name) if kind == "texture" else None
            if body is not None:
                asked = [picture for kind_, picture in asked_by(name, body) if kind_ == "picture"]
                if all(Loaded([pak, *loaded]).find(picture, PICTURES) for picture in asked):
                    out.append((pak, None, repr(lines_of(body))))
                continue
            endings = {"sound": SOUNDS, "model": MODELS, "skin": (".skin",)}.get(kind, PICTURES)
            if kind == "model" and not name.endswith(MODELS):
                endings = (os.path.splitext(name)[1],)
            for other in (name, self.rewrites.get(name)):
                found = other and Loaded([pak]).find(other, endings)
                if found:
                    out.append((pak, found[1], pak.content(found[1])))
                    break
        return out

    def take(self, kind, name, map_):
        """Puts what is missing in the filler, from the best pak that has it."""
        if name in self.clashes:
            return False
        places = self.places(kind, name, self.loaded[map_])
        if not places:
            return False
        # from another version of the map, or else what most have, or else from the smallest
        count = collections.Counter(content for _, _, content in places)
        pak, file, _ = min(places, key=lambda p: (family(p[0].name) != family(map_[1].name), -count[p[2]], p[0].size, p[0].name))
        if file is None:
            body = pak.all_shaders[name]
            self.filler.bodies.setdefault(name, (pak, body))
            for asked_kind, picture in asked_by(name, body):
                found = asked_kind == "picture" and Loaded([pak]).find(picture, PICTURES)
                if found:
                    self.filler.files.setdefault(found[1], (pak, found[1]))
        elif kind == "model":  # with its simpler versions for a distance, and its shadow
            for other in pak.files:
                if re.fullmatch(re.escape(stem(file)) + r"(_[12])?\.(md3|mdc|tag|shadow)", other):
                    self.filler.files.setdefault(other, (pak, other))
        else:
            self.filler.files.setdefault(stem(name) + os.path.splitext(file)[1], (pak, file))
        return True

    def clash(self, map_):
        """What the filler would change in a map that has its own: a shader counts from the lowest pak, and .tga before .jpg."""
        before, out = Loaded(self.loaded[map_]), set()
        for name, (_, body) in self.filler.bodies.items():
            own = before.shaders.get(name)
            if lines_of(own) != lines_of(body) if own is not None else before.find(name, PICTURES):
                out.add(name)
        after = Loaded([*self.loaded[map_], self.filler])
        for name in self.filler.files:
            for endings in (PICTURES, SOUNDS, MODELS):
                if name.endswith(endings) and before.find(name, endings) and after.find(name, endings)[0] is self.filler:
                    out.add(stem(name))
        return out

    def make(self, first):
        """The maps that need the filler. first has what each map leaves out."""
        while True:
            self.filler, needing, todo = Filler(), set(), first
            while todo:
                found = {map_ for map_, missing in todo.items() for kind, name in sorted(missing) if self.take(kind, name, map_)}
                needing |= found
                todo = {map_: self.look(map_, True) for map_ in found}  # a model has textures of its own
            clashes = set().union(*(self.clash(map_) for map_ in needing))
            if not clashes:
                return needing
            print("left out, as another map has its own:", *sorted(clashes))
            self.clashes |= clashes


def read_config(where):
    if "://" in where:
        config = yaml.safe_load(fetch(where)[0])
    else:
        with open(where, encoding="utf-8") as file:
            config = yaml.safe_load(file)
    unknown = set(config) - {"base_url", "game_url", "maps", "rewrites"}
    if unknown or not config.get("base_url") or not config.get("maps"):
        raise SystemExit(f"{where}: " + (f"what is {', '.join(sorted(unknown))}?" if unknown else "it needs base_url and maps"))
    return config


def main():
    out, config = sys.argv[1], read_config(sys.argv[2])
    names = list(dict.fromkeys(str(name).removesuffix(".pk3") for name in config["maps"]))
    rewrites = {stem(norm(asked)): norm(there) for asked, there in (config.get("rewrites") or {}).items()}

    def load(name):
        folder = config.get("game_url") or config["base_url"] if name in GAME else config["base_url"]
        pak = Pak(f"{folder}{name}.pk3" if "://" in folder else os.path.join(folder, f"{name}.pk3"), name)
        pak.want([file for file in pak.files if TEXTS.fullmatch(file) or name not in GAME and MAPS.fullmatch(file)])
        _ = pak.shaders
        return pak

    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        all_paks = list(pool.map(load, [*GAME, *names]))
        maker = Maker(all_paks[:3], all_paks[3:], Pak(f"{out}/engine/legacy/etjs_legacy_assets.pk3"), rewrites)
        missing = dict(zip(maker.loaded, pool.map(lambda map_: maker.look(map_, False), maker.loaded)))
    needing = maker.make(missing)

    folder = os.path.join(out, "filler")
    os.makedirs(folder, exist_ok=True)
    maker.filler.write(f"{folder}/filler.pk3")
    with open(f"{folder}/index.json", "w") as file:
        json.dump(sorted({name for name, _ in needing}), file)

    for map_ in sorted(needing, key=lambda m: m[0]):
        left = len(maker.look(map_, True))
        print(f"{map_[0]}: {len(missing[map_]) - left} filled" + (f", {left} in no pak" if left else ""))
    loaded = sum(pak.file.loaded for pak in all_paks if isinstance(pak.file, Remote))
    print(f"{len(maker.loaded)} maps, {len(needing)} of them need the filler: {len(maker.filler.files)} files and {len(maker.filler.bodies)} shaders,"
          f" {os.path.getsize(f'{folder}/filler.pk3') / 1e6:.1f} MB. Downloaded {loaded / 1e6:.0f} of {sum(pak.size for pak in all_paks) / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
