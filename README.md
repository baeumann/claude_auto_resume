# Claude Auto-Resume

Chrome extension that detects Claude.ai rate-limit banners (EN/DE), waits for the
reset time, and sends a continuation message.

## Install

    chrome://extensions -> Developer mode -> Load unpacked -> select this folder

## Build packages

    python3 package.py        # creates dist/*.zip (+ *.crx if Chrome is found)

## License

MIT
