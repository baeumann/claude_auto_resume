# Claude Auto-Resume

Chrome extension that detects Claude.ai rate-limit banners (EN/DE), waits for the
reset time, and sends a continuation message.

## Install

    chrome://extensions -> Developer mode -> Load unpacked -> select this folder

## Build packages

    python3 package.py        # creates dist/*.zip (+ *.crx if Chrome is found)

## License

MIT

## Publishing a GitHub Release

The repo ships two ways to publish the built packages as GitHub Release assets.

### Manual

    python3 package.py            # build dist/*.zip (+ *.crx if Chrome is found)
    python3 release.py            # create release v<version> and upload assets

`release.py` reads its token from, in order: `GITHUB_TOKEN`, `GH_TOKEN`, or
`gh auth token`. It talks to the GitHub REST API, preferring `requests` and
falling back to the stdlib `urllib` — no extra dependency is required.

Re-running is safe: if the release for the tag already exists, existing assets
are skipped and only new files are uploaded.

### Automated (GitHub Actions)

A workflow at `.github/workflows/release.yml` builds the packages and publishes
them whenever you push a tag matching `v*`:

    git tag v1.2.0
    git push origin v1.2.0

### Consuming from a release

Asset URLs follow GitHub's stable pattern:

    https://github.com/OWNER/REPO/releases/download/v<version>/claude-auto-resume-<version>.zip

Users can download the ZIP, unzip it, and use **Load unpacked** in
`chrome://extensions` — or install the `.crx` directly with Developer mode on.
