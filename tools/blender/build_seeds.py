"""Runner for Open 3D Human Anatomy Atlas build scripts (parts/o0001..o0003/build.py)."""

import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARTS_DIR = ROOT / "parts"
DEFAULT_SLOTS = ("o0001", "o0002", "o0003")


def run_slot(slot_id: str, blender_bin: str, out_dir: Path | None) -> None:
    script = PARTS_DIR / slot_id / "build.py"
    if not script.is_file():
        raise FileNotFoundError(f"Missing build script: {script}")
    out_path = (out_dir / f"{slot_id}.gltf") if out_dir else (PARTS_DIR / slot_id / "part.gltf")
    cmd = [
        blender_bin,
        "-b",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "-P",
        str(script),
        "--",
        "--out",
        str(out_path),
    ]
    subprocess.run(cmd, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run human-anatomy-3d procedural build.py scripts.")
    parser.add_argument("--blender", default="blender", help="Path to Blender executable")
    parser.add_argument("--out-dir", default=None, help="Optional output directory for rebuilt glTF files")
    parser.add_argument("slots", nargs="*", default=list(DEFAULT_SLOTS), help="Slot IDs to build")
    args = parser.parse_args()
    out_dir = Path(args.out_dir) if args.out_dir else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)
    for slot_id in args.slots:
        run_slot(slot_id, args.blender, out_dir)


if __name__ == "__main__":
    main()
