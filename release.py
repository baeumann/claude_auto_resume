#!/usr/bin/env python3
"""
release.py — publish dist/*.zip and dist/*.crx as GitHub Release assets.

Token resolution order:
    GITHUB_TOKEN  ->  GH_TOKEN  ->  `gh auth token`

HTTP backend:
    requests (if installed)  ->  urllib (stdlib fallback)

Usage:
    python3 release.py                       # tag = v<manifest version>
    python3 release.py --tag v1.2.0
    python3 release.py --draft               # create as draft, upload, don't publish
    python3 release.py --repo owner/name     # override auto-detection
    python3 release.py --notes "Bug fixes"   # release body text
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import subprocess
import sys
from pathlib import Path

try:
    import requests
    _HAS_REQUESTS = True
except ImportError:
    _HAS_REQUESTS = False

API = "https://api.github.com"


# ---------------------------------------------------------------------------
# Locate repo + version
# ---------------------------------------------------------------------------

def repo_root() -> Path:
    """Walk up from this file until manifest.json is found."""
    here = Path(__file__).resolve().parent
    for candidate in (here, *here.parents):
        if (candidate / "manifest.json").is_file():
            return candidate
    sys.exit("manifest.json not found above this script.")


def read_version(root: Path) -> str:
    return json.loads((root / "manifest.json").read_text()).get("version", "0.0.0")


# ---------------------------------------------------------------------------
# Resolve owner/repo
# ---------------------------------------------------------------------------

def detect_repo(root: Path) -> tuple[str, str]:
    slug = os.environ.get("GITHUB_REPOSITORY", "")
    if slug and "/" in slug:
        owner, repo = slug.split("/", 1)
        return owner, repo

    try:
        url = subprocess.check_output(
            ["git", "remote", "get-url", "origin"], cwd=root, text=True
        ).strip()
    except Exception:
        sys.exit(
            "Cannot determine repo. Set GITHUB_REPOSITORY=owner/repo, "
            "or add an 'origin' remote in git."
        )

    pattern = (
        r"(?:https?://github\.com/|git@github\.com:)"
        r"([^/]+)/([^/]+?)(?:\.git)?$"
    )
    m = re.match(pattern, url)
    if not m:
        sys.exit(f"Unrecognised remote URL: {url}")
    return m.group(1), m.group(2)


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

def get_token() -> str:
    for var in ("GITHUB_TOKEN", "GH_TOKEN"):
        token = os.environ.get(var)
        if token:
            return token
    try:
        token = subprocess.check_output(
            ["gh", "auth", "token"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        if token:
            return token
    except Exception:
        pass
    sys.exit(
        "No GitHub token found. Export GITHUB_TOKEN, or run `gh auth login`."
    )


def api_headers(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }


# ---------------------------------------------------------------------------
# Minimal HTTP wrapper (requests or urllib)
# ---------------------------------------------------------------------------

def http(method, url, token, json_body=None, data=None, content_type=None):
    headers = api_headers(token)
    if content_type:
        headers["Content-Type"] = content_type

    if _HAS_REQUESTS:
        resp = requests.request(
            method, url, headers=headers,
            json=json_body, data=data, timeout=120,
        )
        if resp.status_code >= 400:
            sys.exit(f"{method} {url} -> {resp.status_code}: {resp.text[:300]}")
        return resp.json() if resp.content else None

    import urllib.error
    import urllib.request

    body = None
    if json_body is not None:
        body = json.dumps(json_body).encode()
        headers["Content-Type"] = "application/json"
    elif data is not None:
        body = data

    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        sys.exit(
            f"{method} {url} -> {exc.code}: {exc.read().decode()[:300]}"
        )


# ---------------------------------------------------------------------------
# Release helpers
# ---------------------------------------------------------------------------

def get_or_create_release(owner, repo, tag, token, draft=False, notes=""):
    base = f"{API}/repos/{owner}/{repo}"

    # Does the release already exist? If so, reuse it so re-runs are idempotent.
    try:
        existing = http("GET", f"{base}/releases/tags/{tag}", token)
        if existing and existing.get("id"):
            print(f"Release {tag} already exists (id {existing['id']})")
            return existing
    except SystemExit:
        pass  # 404 -> fall through and create

    payload = {
        "tag_name": tag,
        "name": f"Claude Auto-Resume {tag}",
        "body": notes or f"Automated release {tag}",
        "draft": draft,
        "prerelease": False,
    }
    release = http("POST", f"{base}/releases", token, json_body=payload)
    print(f"Created release {tag} (id {release['id']})")
    return release


def upload_asset(release, path: Path, token):
    upload_url = release["upload_url"].split("{", 1)[0]
    url = f"{upload_url}?name={path.name}"
    ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    data = path.read_bytes()
    asset = http("POST", url, token, data=data, content_type=ctype)
    print(
        f"  uploaded {path.name} ({len(data) / 1024:.1f} KB)"
        f" -> {asset.get('browser_download_url')}"
    )
    return asset


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="Create a GitHub Release and upload dist/ assets."
    )
    parser.add_argument("--tag", help="Release tag (default: v<manifest version>)")
    parser.add_argument("--draft", action="store_true")
    parser.add_argument("--notes", default="")
    parser.add_argument("--dist", default="dist", help="Assets directory")
    parser.add_argument("--repo", default=None, help="owner/repo override")
    args = parser.parse_args()

    root = repo_root()
    version = read_version(root)
    tag = args.tag or f"v{version}"

    if args.repo:
        owner, repo = args.repo.split("/", 1)
    else:
        owner, repo = detect_repo(root)

    token = get_token()

    dist = root / args.dist
    if not dist.is_dir():
        sys.exit(f"No '{args.dist}' directory. Run `python3 package.py` first.")

    assets = sorted(
        p for p in dist.iterdir()
        if p.is_file() and p.suffix in (".zip", ".crx")
    )
    if not assets:
        sys.exit(
            f"No .zip/.crx assets in {dist}. Run `python3 package.py` first."
        )

    print(f"Repo:    {owner}/{repo}")
    print(f"Tag:     {tag}")
    print(f"Assets:  {[p.name for p in assets]}")

    release = get_or_create_release(
        owner, repo, tag, token, draft=args.draft, notes=args.notes
    )

    already = {a["name"] for a in release.get("assets", [])}
    for asset in assets:
        if asset.name in already:
            print(f"  skip {asset.name} (already uploaded)")
            continue
        upload_asset(release, asset, token)

    print(f"\nRelease URL: {release['html_url']}")


if __name__ == "__main__":
    main()
