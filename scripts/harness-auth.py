#!/usr/bin/env python3
"""Record harness login failures seen in cycle logs, and report whether one still stands."""
import datetime
import json
import os
import re
import sys
import tempfile
from unittest.mock import patch

USAGE = """usage:
  harness-auth.py scan [--strict] <data-dir> <cycle-log>...   record failures; --strict matches only Codex's own error lines
  harness-auth.py status <data-dir> <harness>                 JSON: {"failed": bool, "at": ..., "error": ...}
  harness-auth.py selftest"""

# Codex's own timestamped auth-error log line, which quoted text in a review cannot produce.
STRICT = {
    "codex": re.compile(r"^\S+Z\s+ERROR codex\S*:.*(token_revoked|invalidated oauth token)", re.I),
}

SIGNATURES = {
    "codex": re.compile(
        r"token_revoked|invalidated oauth token|refresh token was revoked"
        r"|access token could not be refreshed", re.I),
    "claude-code": re.compile(
        r"OAuth token has expired|Invalid API key|Please run /login"
        r"|\"type\"\s*:\s*\"authentication_error\"", re.I),
}


def credentials_path(harness):
    home = os.environ.get("HOME", "/root")
    if harness == "codex":
        return os.path.join(os.environ.get("CODEX_HOME") or os.path.join(home, ".codex"),
                            "auth.json")
    if harness == "claude-code":
        return os.path.join(os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(home, ".claude"),
                            ".credentials.json")
    return None


def _state_file(data_dir):
    return os.path.join(data_dir, "state", "harness-auth.json")


def load(data_dir):
    try:
        with open(_state_file(data_dir)) as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def save(data_dir, state):
    path = _state_file(data_dir)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path))
    with os.fdopen(fd, "w") as fh:
        json.dump(state, fh, indent=2)
    os.replace(tmp, path)


def find_failures(text, strict=False):
    """{harness: matching line} for every harness whose auth failure appears."""
    found = {}
    for harness, pattern in (STRICT if strict else SIGNATURES).items():
        for line in text.splitlines():
            if pattern.search(line):
                found[harness] = line.strip()[:300]
                break
    return found


def scan(data_dir, logs, now=None, strict=False):
    text = ""
    for p in logs:
        try:
            with open(p, errors="replace") as fh:
                text += fh.read() + "\n"
        except OSError:
            pass
    found = find_failures(text, strict)
    if not found:
        return {}
    now = now or datetime.datetime.now(datetime.timezone.utc).timestamp()
    state = load(data_dir)
    new = {}
    for harness, line in found.items():
        if not state.get(harness) or not current(state[harness], harness):
            new[harness] = line
        state[harness] = {"failedAt": now, "error": line}
    save(data_dir, state)
    return new


def current(entry, harness, cred_mtime=None):
    """True until the credentials file is written after the failure."""
    if not entry or "failedAt" not in entry:
        return False
    if cred_mtime is None:
        try:
            cred_mtime = os.path.getmtime(credentials_path(harness))
        except (OSError, TypeError):
            return True
    return cred_mtime <= entry["failedAt"]


def status(data_dir, harness):
    entry = load(data_dir).get(harness)
    if not current(entry, harness):
        return {"failed": False}
    at = datetime.datetime.fromtimestamp(entry["failedAt"], datetime.timezone.utc)
    return {"failed": True, "at": at.isoformat(timespec="seconds"), "error": entry["error"]}


def selftest():
    ok = 0
    codex_401 = ("ERROR: unexpected status 401 Unauthorized: Encountered invalidated oauth "
                 "token for user, failing request, auth error code: token_revoked")
    assert set(find_failures(codex_401)) == {"codex"}; ok += 1
    assert set(find_failures("Your access token could not be refreshed because your refresh "
                             "token was revoked. Please log out and sign in again.")) == {"codex"}; ok += 1
    assert set(find_failures('API Error: 401 {"type":"error","error":{"type":"authentication_error",'
                             '"message":"OAuth token has expired."}}')) == {"claude-code"}; ok += 1
    assert find_failures("curl: HTTP 401 from dev.azure.com") == {}; ok += 1
    assert find_failures("all good") == {}; ok += 1
    codex_log = ("2026-11-16T17:42:33.245078Z ERROR codex_models_manager::manager: failed to refresh "
                 "available models: unexpected status 401 Unauthorized: Encountered invalidated oauth token")
    assert set(find_failures(codex_log, strict=True)) == {"codex"}; ok += 1
    assert find_failures("    assert 'token_revoked' in reply", strict=True) == {}; ok += 1
    assert find_failures('API Error: 401 {"type":"authentication_error"}', strict=True) == {}; ok += 1

    with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, {"CODEX_HOME": d}):
        log = os.path.join(d, "cycle.log")
        credential = os.path.join(d, "auth.json")
        with open(log, "w") as fh:
            fh.write("[review-wrapper] running codex\n" + codex_401 + "\n")
        with open(credential, "w") as fh:
            fh.write("{}")
        os.utime(credential, (900, 900))
        assert scan(d, [log], now=1000.0) == {"codex": codex_401}; ok += 1
        assert scan(d, [log], now=1060.0) == {}; ok += 1
        entry = load(d)["codex"]
        assert current(entry, "codex"); ok += 1
        os.utime(credential, (2000, 2000))
        assert not current(entry, "codex"); ok += 1
        assert scan(d, [log], now=2060.0) == {"codex": codex_401}; ok += 1
        assert not current(None, "codex"); ok += 1
    print(f"selftest: {ok} passed")


def main(argv):
    strict = "--strict" in argv
    argv = [a for a in argv if a != "--strict"]
    if argv[:1] == ["scan"] and len(argv) >= 3:
        for harness, line in scan(argv[1], argv[2:], strict=strict).items():
            print(f"{harness}: {line}")
    elif argv[:1] == ["status"] and len(argv) == 3:
        print(json.dumps(status(argv[1], argv[2])))
    elif argv[:1] == ["selftest"]:
        selftest()
    else:
        print(USAGE)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
