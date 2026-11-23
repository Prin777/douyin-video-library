"""Inspect or update the downloader's local login configuration."""
import os
from pathlib import Path
import sys
import tempfile
import time

import yaml


def cookie_from(config):
    if isinstance(config, dict):
        cookie = config.get("cookie")
        if isinstance(cookie, str) and cookie.strip() and not any(ord(c) < 32 for c in cookie):
            return cookie
    return None


def main():
    config_path = Path(sys.argv[1]) / "config.yaml"
    importing = sys.argv[2] == "import"
    if importing:
        try:
            incoming = yaml.safe_load(sys.stdin.buffer.read().decode("utf-8-sig"))
        except (yaml.YAMLError, UnicodeError):
            return 2
        cookie = cookie_from(incoming)
        if not cookie:
            return 2
    try:
        existing = yaml.safe_load(config_path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        existing = {}
    if existing is None:
        existing = {}
    if not isinstance(existing, dict):
        return 3
    if not importing:
        return 0 if cookie_from(existing) else 2

    existing["cookie"] = cookie
    updated = incoming.get("cookie_updated_at")
    existing["cookie_updated_at"] = updated if type(updated) is int and updated > 0 else int(time.time())
    config_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=config_path.parent, delete=False
    ) as file:
        temporary = Path(file.name)
        try:
            with file:
                yaml.safe_dump(existing, file, allow_unicode=True, sort_keys=False)
            os.replace(temporary, config_path)
        finally:
            temporary.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, UnicodeError, yaml.YAMLError):
        sys.exit(3)
