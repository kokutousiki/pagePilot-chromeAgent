"""Build a Chrome-ready ZIP containing only PagePilot runtime files."""
from pathlib import Path
from hashlib import sha256
import json
import zipfile

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = (
    "manifest.json", "LICENSE", "background.js", "content.js",
    "sidepanel.html", "sidepanel.css", "sidepanel.js", "workbench.css",
    "welcome.html", "welcome.css", "welcome.js"
)


def build():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    files = [ROOT / name for name in RUNTIME]
    files += sorted((ROOT / "lib").glob("*.js"))
    files += [ROOT / icon for icon in manifest["icons"].values()]
    archive = ROOT / ("PagePilot-v" + manifest["version"] + ".zip")
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as output:
        for file in files:
            output.write(file, file.relative_to(ROOT).as_posix())
    with zipfile.ZipFile(archive) as check:
        if check.testzip() or any(check.read(file.relative_to(ROOT).as_posix()) != file.read_bytes() for file in files):
            raise RuntimeError("Packaged contents do not match source files")
    print(archive, len(files), "files", archive.stat().st_size, "bytes")
    print("SHA256", sha256(archive.read_bytes()).hexdigest())


if __name__ == "__main__":
    build()
