#!/usr/bin/env python3
"""Build Chrome packages (ZIP + optional CRX) into dist/."""
from __future__ import annotations
import argparse, json, shutil, subprocess, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
EXTENSION_FILES = ["manifest.json", "background.js", "content.js", "popup.html", "popup.js"]

CHROME_CANDIDATES = [
    "google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]

def find_chrome():
    for c in CHROME_CANDIDATES:
        p = shutil.which(c)
        if p: return p
        if Path(c).exists(): return c
    return None

def build_zip(version):
    zip_path = DIST / f"claude-auto-resume-{version}.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in EXTENSION_FILES:
            zf.write(ROOT / name, name)
    return zip_path

def build_crx(version, chrome):
    staging = DIST / "_staging"
    if staging.exists(): shutil.rmtree(staging)
    staging.mkdir(parents=True)
    for name in EXTENSION_FILES:
        shutil.copy2(ROOT / name, staging / name)
    pem = DIST / "claude-auto-resume.pem"
    cmd = [chrome, f"--pack-extension={staging}"]
    if pem.exists(): cmd.append(f"--pack-extension-key={pem}")
    try:
        subprocess.run(cmd, capture_output=True, timeout=60)
    except (subprocess.TimeoutExpired, FileNotFoundError):
        shutil.rmtree(staging, ignore_errors=True)
        return None
    crx_src = DIST / "_staging.crx"
    crx_dst = DIST / f"claude-auto-resume-{version}.crx"
    if not crx_src.exists():
        shutil.rmtree(staging, ignore_errors=True)
        return None
    if crx_dst.exists(): crx_dst.unlink()
    crx_src.rename(crx_dst)
    pem_src = DIST / "_staging.pem"
    if pem_src.exists() and not pem.exists(): pem_src.rename(pem)
    shutil.rmtree(staging, ignore_errors=True)
    return crx_dst

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--zip-only", action="store_true")
    p.add_argument("--clean", action="store_true")
    args = p.parse_args()

    version = json.loads((ROOT / "manifest.json").read_text()).get("version", "0.0.0")
    if args.clean and DIST.exists(): shutil.rmtree(DIST)
    DIST.mkdir(exist_ok=True)

    zp = build_zip(version)
    print(f"ZIP: {zp.name} ({zp.stat().st_size/1024:.1f} KB)")

    if not args.zip_only:
        chrome = find_chrome()
        if not chrome:
            print("CRX: skipped (no Chrome found)")
        else:
            crx = build_crx(version, chrome)
            if crx: print(f"CRX: {crx.name} ({crx.stat().st_size/1024:.1f} KB)")
            else: print("CRX: failed")

if __name__ == "__main__":
    main()
