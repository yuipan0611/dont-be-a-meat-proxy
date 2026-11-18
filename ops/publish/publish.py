#!/usr/bin/env python3
"""Prepare, verify and fast-forward the standalone public mirror."""

import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

import offline_ci

HERE = Path(__file__).resolve().parent
RULES = HERE / "rules"
sys.path.insert(0, str(RULES))
import redact


# Repository overrides from the calling shell must never redirect Git writes
# from the disposable clone to the source worktree.
GIT_LOCAL_ENV = {
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
    "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE",
    "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX",
    "GIT_SHALLOW_FILE", "GIT_COMMON_DIR",
}


def git_environment(overrides=None):
    env = {k: v for k, v in os.environ.items() if k not in GIT_LOCAL_ENV}
    env.update(overrides or {})
    return env


class PublishError(Exception):
    pass


def run(args, label, *, cwd=None, env=None):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True)
    if result.returncode:
        # Git, Docker and scanner errors may include original secret material.
        raise PublishError(f"{label} failed (exit {result.returncode})")
    return result.stdout


def git(repo, *args, label=None, env=None):
    command = ["git", "--no-replace-objects", "-c", "core.hooksPath=/dev/null",
               "-c", "commit.gpgSign=false", "-c", "core.quotePath=false"]
    if repo:
        command += ["-C", str(repo)]
    return run([*command, *args], label or f"git {args[0]}", env=git_environment(env))


def git_text(repo, *args, **kwargs):
    return git(repo, *args, **kwargs).decode("utf-8", "replace").strip()


def oid(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{40}", value):
        raise PublishError("Expected a full SHA-1 commit in local state")
    return value


def atomic_json(path, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            json.dump(value, handle, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


@contextmanager
def lock(directory):
    with (directory / ".lock").open("ab") as handle:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def read_config(directory):
    for name in ("state.json", "sensitive.txt", "identity"):
        path = directory / name
        if path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077:
            raise PublishError(f"Create private {name} with mode 0600 in the config directory")
    state = json.loads((directory / "state.json").read_text())
    oid(state["private_head"])
    oid(state["public_head"])
    identity = (directory / "identity").read_text().strip()
    author = re.fullmatch(r"([^<>\r\n]+) <([A-Za-z0-9.+_-]+@users\.noreply\.github\.com)>", identity)
    if not author:
        raise PublishError("identity must contain the approved GitHub noreply name and email")
    origin = state["origin"]
    if not isinstance(origin, str) or not (origin.startswith("https://github.com/") or Path(origin).is_absolute()):
        raise PublishError("origin must be a GitHub HTTPS URL or an absolute local clone path")
    return state, author.groups()


def clone(source, dest, branch):
    git(None, "clone", "--quiet", "--no-local", "--single-branch", "--no-tags",
        "--branch", branch, "--", str(source), str(dest), label=f"fresh {branch} clone")


def public_head(origin):
    remote = git_text(None, "ls-remote", "--exit-code", "--refs", "--",
                      origin, "refs/heads/main", label="read public HEAD")
    return oid(remote.split()[0])


def commit_mailmap(repo, author, target):
    emails = git_text(repo, "log", "--all", "--format=%ae%n%ce").splitlines()
    if any(not email or re.search(r"[<>\s]", email) for email in emails):
        raise PublishError("Private history has malformed author or committer metadata")
    template = (RULES / "mailmap.template").read_text()
    target.write_text("".join(template.format(public_name=author[0], public_email=author[1],
                                              private_email=email) for email in sorted(set(emails))))


def filter_source(repo, work, author, config):
    mailmap = work / "mailmap"
    commit_mailmap(repo, author, mailmap)
    env = {"PYTHONPATH": str(RULES), "PYTHONDONTWRITEBYTECODE": "1",
           "HUB_PUBLISH_SENSITIVE": str(config / "sensitive.txt")}
    git(repo, "filter-repo", "--quiet", "--prune-empty", "never", "--prune-degenerate", "never",
        "--replace-refs", "delete-no-add", "--mailmap", str(mailmap),
        "--file-info-callback", str(RULES / "file-callback.py"),
        "--message-callback", str(RULES / "message-callback.py"),
        env=env, label="git-filter-repo on the fresh master clone")
    rows = (repo / ".git/filter-repo/commit-map").read_text().splitlines()[1:]
    return dict(row.split() for row in rows)


def safe_path(rules, raw):
    path = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else raw
    return "<redacted-path>" if any(rules.findings(path, path.encode())) else ascii(path)


def prepare(source, work, config, state, author, rules):
    if public_head(state["origin"]) != state["public_head"]:
        raise PublishError("Public HEAD changed since the local mapping. Reconcile the mapping with PM")
    candidate = work / "candidate"
    with tempfile.TemporaryDirectory(prefix="staging-", dir=work) as temporary:
        stage = Path(temporary)
        private = stage / "private"
        replay = stage / "replay"
        clone(source, private, "master")
        head = git_text(private, "rev-parse", "HEAD")
        chain = git_text(private, "rev-list", "--first-parent", "HEAD").splitlines()
        if state["private_head"] not in chain:
            raise PublishError("Mapped private commit is absent from the first-parent master history")
        additions = list(reversed(chain[:chain.index(state["private_head"])]))
        filtered = filter_source(private, stage, author, config) if additions else {}
        clone(state["origin"], replay, "main")
        if git_text(replay, "rev-parse", "HEAD") != state["public_head"]:
            raise PublishError("Public HEAD changed during prepare")
        if additions:
            git(replay, "fetch", "--quiet", "--no-tags", "--", str(private), "refs/heads/master")
        mapped = []
        skipped = 0
        for original in additions:
            revision = oid(filtered[original])
            before, after = (git_text(replay, "rev-parse", f"{commit}^{{tree}}")
                             for commit in (revision + "^1", revision))
            if before == after:
                skipped += 1
                continue
            try:
                date = git_text(replay, "show", "-s", "--format=%cI", revision)
                env = {"GIT_COMMITTER_DATE": date}
                git(replay, "-c", f"user.name={author[0]}", "-c", f"user.email={author[1]}",
                    "-c", "rerere.enabled=false", "cherry-pick", "--no-edit", "-m", "1", revision,
                    label=f"replay {original[:12]}", env=env)
            except PublishError as exc:
                paths = git(replay, "diff", "--name-only", "-z", "--diff-filter=U").split(b"\0")[:-1]
                if paths:
                    print("Conflict paths: " + ", ".join(safe_path(rules, path) for path in paths),
                          file=sys.stderr)
                raise PublishError(f"{exc}. Resolve the private/public delta before preparing again") from None
            mapped.append({"private": original, "public": git_text(replay, "rev-parse", "HEAD")})
        clone(replay, candidate, "main")
        git(candidate, "remote", "set-url", "origin", state["origin"])
    record = {
        "base": state, "private_head": head, "public_head": git_text(candidate, "rev-parse", "refs/heads/main"),
        "commits": mapped, "skipped": skipped,
    }
    atomic_json(work / "candidate.json", record)
    print(f"Prepared {len(mapped)} delta commit(s), {skipped} empty after filtering")
    print(f"Work directory: {work}")


def verify_candidate_ref(candidate, record):
    expected = oid(record["public_head"])
    current = git_text(candidate, "rev-parse", "refs/heads/main")
    if expected != current:
        raise PublishError("Candidate main changed. Run prepare in a new work directory")
    return expected


def seal(config, record):
    digest = hashlib.sha256(json.dumps(record, sort_keys=True).encode())
    inputs = [config / "identity", config / "sensitive.txt", HERE / "publish.py", HERE / "offline_ci.py",
              *sorted(path for path in RULES.iterdir() if path.is_file())]
    for path in inputs:
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def scan_history(repo, trees, rules, author):
    # Map each historical path/blob pair to one representative commit.
    files = {}
    count = 0
    failed = False
    log = git(repo, "log", "--all", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00")
    info = log.removesuffix(b"\n").removesuffix(b"\0").split(b"\0")
    if len(info) % 6 or not info:
        raise PublishError("Invalid Git history or metadata")
    expected = tuple(field.encode() for field in author)
    messages = trees / "commit-messages"
    messages.mkdir()
    for index in range(0, len(info), 6):
        commit, name, email, committer, committer_email, message = info[index:index + 6]
        revision = oid(commit.strip().decode())
        count += 1
        (messages / f"{revision}.txt").write_bytes(message)
        if (name, email, committer, committer_email) != (*expected, *expected):
            print(f"Unexpected author or committer at {revision}", file=sys.stderr)
            failed = True
        for rule, line in rules.findings("", message):
            print(f"{rule} at {revision}:commit message:{line}", file=sys.stderr)
            failed = True
        for entry in git(repo, "ls-tree", "-r", "-z", revision).split(b"\0")[:-1]:
            header, path = entry.split(b"\t", 1)
            mode, kind, blob = header.split()
            if kind != b"blob":
                print(f"Unsupported tree entry at {revision}:{safe_path(rules, path)}", file=sys.stderr)
                failed = True
                continue
            files.setdefault((path, oid(blob.decode())), revision)
    if not files:
        raise PublishError("No files found in candidate history")

    git_command = ["git", "--no-replace-objects", "-C", str(repo), "cat-file", "--batch"]
    with subprocess.Popen(git_command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, env=git_environment()) as reader:
        try:
            for (path, blob), revision in files.items():
                reader.stdin.write(blob.encode() + b"\n")
                reader.stdin.flush()
                header = reader.stdout.readline().split()
                if len(header) != 3 or header[:2] != [blob.encode(), b"blob"]:
                    raise PublishError(f"Unable to read historical blob {blob}")
                data = reader.stdout.read(int(header[2]))
                if reader.stdout.read(1) != b"\n":
                    raise PublishError(f"Incomplete historical blob {blob}")
                filename = os.fsdecode(path)
                safe = safe_path(rules, path)
                prefix = f"{revision}:{safe}"
                if redact.removed(filename) or safe == "<redacted-path>":
                    print(f"Excluded or sensitive path at {prefix}", file=sys.stderr)
                    failed = True
                for rule, line in rules.findings(filename, data):
                    print(f"{rule} at {prefix}:{line}", file=sys.stderr)
                    failed = True
                # The object ID separates versions of one path and keeps the original
                # pathname available for Gitleaks' file-specific rules.
                target = trees / blob / filename
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
        finally:
            reader.stdin.close()
        if reader.wait():
            raise PublishError("Could not read candidate history")
    print(f"Sensitive-content and identity scan: {count} commits, {len(files)} historical path/blob pairs"
          + (" (findings above)" if failed else ", 0 findings"), flush=True)
    return not failed


def gitleaks(repo, trees, stage, rules):
    if run(["gitleaks", "version"], "Gitleaks version").strip() != b"8.30.1":
        raise PublishError("Verification requires Gitleaks 8.30.1")
    trusted = stage / "gitleaks.toml"
    trusted.write_text("[extend]\nuseDefault = true\n")
    ignores = stage / ".gitleaksignore"
    ignores.write_text("")
    scans = (
        ("git", repo, ["--log-opts=--all --root -m --full-history"]),
        ("dir", trees, []),
    )
    success = True
    for mode, target, extra in scans:
        report = stage / f"gitleaks-{mode}.json"
        result = subprocess.run(
            ["gitleaks", mode, "--config", str(trusted), "--gitleaks-ignore-path", str(ignores),
             "--redact=100", "--report-format=json", "--report-path", str(report),
             "--exit-code=11", "--no-banner", *extra, str(target)],
            cwd=stage, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=git_environment(),
        )
        if result.returncode not in (0, 11) or not report.exists():
            raise PublishError(f"Gitleaks {mode} scan failed (exit {result.returncode})")
        findings = json.loads(report.read_text()) or []
        if (result.returncode == 11) != bool(findings):
            raise PublishError(f"Gitleaks {mode} status did not match its report")
        print(f"Gitleaks {mode}: {len(findings)} findings", flush=True)
        for finding in findings:
            raw_file = finding["File"]
            if mode == "dir":
                raw_file = str(Path(raw_file).relative_to(trees)) if Path(raw_file).is_absolute() else raw_file
            rule = finding["RuleID"]
            revision = finding.get("Commit") or "snapshot"
            print(f"{rule} at {revision}:{safe_path(rules, raw_file)}:{int(finding['StartLine'])}", file=sys.stderr)
        success &= not findings
    return success


def verify(candidate, work, config, record, rules, author):
    stamp = work / "verified.json"
    stamp.unlink(missing_ok=True)
    expected = verify_candidate_ref(candidate, record)
    inputs_before = seal(config, record)
    with tempfile.TemporaryDirectory(prefix="verify-", dir=work) as temporary:
        stage = Path(temporary)
        clean = stage / "clean"
        trees = stage / "trees"
        trees.mkdir()
        clone(candidate, clean, "main")
        git(clean, "remote", "remove", "origin")
        if git_text(clean, "rev-parse", "HEAD") != expected:
            raise PublishError("Candidate changed while making verification clone")
        sensitive_passed = scan_history(clean, trees, rules, author)
        secrets_passed = gitleaks(clean, trees, stage, rules)
        if not (sensitive_passed and secrets_passed):
            raise PublishError("Verification failed. Fix the rules or private source and prepare again")
        logs = Path(tempfile.mkdtemp(prefix="ci-", dir=work))
        print(f"Offline CI log directory: {logs / 'logs'}", flush=True)
        if not offline_ci.run(clean, logs / "logs"):
            raise PublishError("Offline CI failed. Inspect the private CI logs")
    if inputs_before != seal(config, record):
        raise PublishError("Verification inputs changed during the run. Verify again")
    atomic_json(stamp, {"seal": inputs_before})
    print(f"Verified {expected}")


def verification_matches(work, config, record):
    stamp = work / "verified.json"
    return stamp.is_file() and json.loads(stamp.read_text()) == {"seal": seal(config, record)}


def check_origin(candidate, record, state, *, allow_published=False):
    expected = verify_candidate_ref(candidate, record)
    base = record["base"]
    updated = {**base, "private_head": record["private_head"], "public_head": expected}
    if state != base and (not allow_published or state != updated):
        raise PublishError("Local state changed. Prepare a fresh candidate")
    remote = public_head(base["origin"])
    if remote != base["public_head"] and (not allow_published or remote != expected):
        raise PublishError("Public HEAD advanced or diverged. Fast-forward refused; reconcile with PM")
    git(candidate, "merge-base", "--is-ancestor", remote, expected, label="fast-forward ancestor check")
    return remote, expected, updated


def diff(candidate, work, config, record, state):
    remote, expected, _ = check_origin(candidate, record, state)
    print(f"Fast-forward {remote} -> {expected}")
    if not record["commits"]:
        print("No publishable commit changes")
    verified = verification_matches(work, config, record)
    for pair in record["commits"]:
        revision = oid(pair["public"])
        title = git_text(candidate, "show", "-s", "--format=%s", revision) if verified else ""
        print(f"{oid(pair['private'])[:12]} -> {revision[:12]}  {title}".rstrip())
    print(f"Skipped {record['skipped']} empty delta commit(s)")


def push(candidate, work, config, record, state, confirm):
    remote, expected, updated = check_origin(candidate, record, state, allow_published=confirm)
    if not confirm:
        print(f"Dry-run: {remote} -> {expected}; require verification and --confirm to publish")
        return
    if not verification_matches(work, config, record):
        raise PublishError("Current candidate and rules have not passed verify")
    origin = record["base"]["origin"]
    if remote != expected:
        targets = git_text(candidate, "remote", "get-url", "--push", "--all", "origin").splitlines()
        if targets != [origin]:
            raise PublishError("Candidate origin has an unexpected push URL")
        git(candidate, "-c", "remote.origin.mirror=false", "-c", "push.followTags=false",
            "push", "--porcelain", "--no-force", "--recurse-submodules=no", "origin",
            f"{expected}:refs/heads/main", label="fast-forward push to origin main")
    if public_head(origin) != expected:
        raise PublishError("Could not confirm published HEAD. Reconcile with PM before retrying")
    atomic_json(config / "state.json", updated)
    print(f"Confirmed public HEAD {expected}; saved the private-to-public mapping")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("prepare", "verify", "diff", "push"))
    parser.add_argument("--source", type=Path, default=HERE.parents[1])
    parser.add_argument("--config-dir", type=Path, default=Path.home() / ".config/hub-publish")
    parser.add_argument("--work-dir", type=Path, help="New directory for prepare; same directory for later steps")
    parser.add_argument("--confirm", action="store_true", help="Only for push after PM obtains YUI approval")
    args = parser.parse_args()
    if args.confirm and args.command != "push":
        parser.error("--confirm is only valid for push")
    if args.command != "prepare" and not args.work_dir:
        parser.error("--work-dir is required after prepare")
    config = args.config_dir.resolve()
    source = args.source.resolve()
    if config.is_relative_to(source):
        raise PublishError("Store private config outside the source repository")
    if not config.is_dir():
        raise PublishError("Create the private configuration directory before publishing")
    work = args.work_dir.resolve() if args.work_dir else Path(tempfile.mkdtemp(prefix="hub-publish-"))
    if work.is_relative_to(source):
        raise PublishError("Store the publish work directory outside the source repository")
    # Keep state and verification stable within a run, including concurrent workers.
    with lock(config):
        state, author = read_config(config)
        rules = redact.Redactor(redact.load_literals(config / "sensitive.txt"))
        if args.command == "prepare":
            if args.work_dir:
                work.mkdir(mode=0o700)
            print(f"Preparing in: {work}", flush=True)
            prepare(source, work, config, state, author, rules)
            return
        candidate = work / "candidate"
        record = json.loads((work / "candidate.json").read_text())
        if args.command == "verify":
            verify(candidate, work, config, record, rules, author)
        elif args.command == "diff":
            diff(candidate, work, config, record, state)
        else:
            push(candidate, work, config, record, state, args.confirm)


if __name__ == "__main__":
    try:
        main()
    except PublishError as error:
        sys.exit(str(error))
    except BlockingIOError:
        sys.exit("Another publish command is using the private configuration")
    except (OSError, ValueError, KeyError, TypeError, StopIteration, ImportError) as error:
        sys.exit(f"Publish failed ({type(error).__name__}). Inspect the local config, dependency or workflow")
