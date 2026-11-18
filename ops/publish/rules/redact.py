"""P-8 redaction rules and an independent scan of the resulting content."""

import hashlib
import ipaddress
import os
from pathlib import Path
import re


RULES = Path(__file__).parent
PATH_RULES = [
    re.compile(line) for line in (RULES / "remove-paths.txt").read_text().splitlines()
    if line and not line.startswith("#")
]

NUMBER = rb"(?<![A-Za-z0-9])[0-9]{17,20}(?![A-Za-z0-9])"
EMAIL = (rb"(?i)(?<![A-Z0-9.!%+_-])(?!hub-token-applier@[A-Z0-9_-]+\.(?:service|timer)(?![A-Z0-9_-]))[A-Z0-9]"
         rb"[A-Z0-9.!%+_-]*@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,63}(?![A-Z0-9_.-])")
TOKEN = (
    rb"(?i)(?:\b(?:gh[pousr]_|github_pat_|xox[baprs]-|gsk_|sk-(?:proj-|ant-api\d+-)?|AKIA|sbp_|sb_secret_)"
    rb"[A-Za-z0-9_-]{12,}|\bAIza[A-Za-z0-9_-]{30,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\."
    rb"[A-Za-z0-9_-]{8,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\b(?:mfa\.[A-Za-z0-9_-]{30,}|"
    rb"mph_[A-Za-z0-9_-]{30,}|[A-Za-z0-9_-]{20,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{25,40})\b)"
)
IP = re.compile(
    rb"(?<![A-Za-z0-9.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![A-Za-z0-9]|\.[0-9])|"
    rb"(?<![A-Za-z0-9:])(?=[a-fA-F0-9:]*:)(?:[a-fA-F0-9]{0,4}:){2,7}[a-fA-F0-9]{0,4}(?![A-Za-z0-9:])"
)
TEST_NETWORKS = tuple(ipaddress.ip_network(network) for network in
                      ("192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32"))
# Public baseline uses these address-like literals in these specific examples.
ADDRESS_EXAMPLES = {
    "docs/ops/runbook-H01-vps-prep.md": {b"1.1.1.1", b"8.8.8.8"},
    "docs/research/F-01-agent-mail-spike.md": {b"2.13.0.2"},
    "docs/research/F-08-hostinger-vscode.md": {b"123.45.67.89"},
    "ops/test/test_hub_ops.py": {b"10.0.0.5"},
}

PATTERNS = {
    "17–20 digit ID": re.compile(NUMBER),
    "email": re.compile(EMAIL),
    "personal path": re.compile(rb"""(?:/Users/|(?i:[A-Z]:[\\/]+Users[\\/]+))[^/\\\s<>"'\x60]+"""),
    "execution ID": re.compile(rb"\b(?:term|dispatch|task|ctx|run|msg)_[0-9a-f]{12,}(?:-[0-9a-f]+)*\b"),
    "private host": re.compile(rb"(?i)[a-z0-9-]+\.hostinger\.cloud|(?:[a-z0-9-]+\.)*(?:hsrv|hstgr)\.cloud|\bsrv[0-9]+\b"),
    "legacy runtime path": re.compile(rb"(?<![A-Za-z0-9_.-])\.local(?=[/\s\"'\x60]|$)"),
    "token pattern": re.compile(TOKEN),
}
SCHOOL = (
    ("老師的開發流程", "專案開發流程"), ("老師開發流程", "專案開發流程"),
    ("老師流程", "專案流程"), ("老師提示詞", "流程提示詞"), ("老師", "指導者"),
    ("教師", "指導者"), ("課程", "專案"), ("期末專題", "團隊專題"),
    ("期末發表", "專案展示"), ("期末", "專案結束"), ("課堂", "團隊"),
    ("同學", "協作者"), ("學生", "個人"), ("教室", "工作空間"),
    ("一學期", "一個開發週期"), ("教材", "流程參考"),
)
# Three exact P-8 lines mention the detector marker. Existing synthetic fixtures
# retain Gitleaks' inline behavior. No new or altered allow marker is accepted.
INLINE_MARKERS = {
    "docs/ops/L07-validator.md": "04739d8bef982f5021d05e1c337c1098886767977b6fedac8fb9255f4f34116f",
    "ops/test/validator-local-stack.mjs": "a18f4c34d50d64c954af03599d5cacaea5f6c3def9d0da63a69715408da1a643",
    "server/validator/validator_test.go": "9d5a05d2d826c0c21bf1072e81a47dc962073c6a67d32dca6c9917abe7ce3e58",
}
REPLACEMENTS = {
    b"secret": b"<REDACTED_VALUE>", b"ip": b"<VPS_IP>", b"domain": b"example.invalid",
    b"org": b"example-org", b"user": b"example-user", b"launcher": b"invalid.example.",
    b"local-path": b"/project", b"maintainer": "維護者".encode(),
}


def load_literals(path):
    """One literal per line, optionally prefixed with a category and tab."""
    literals = {}
    for line_number, line in enumerate(path.read_bytes().splitlines(), 1):
        if not line.strip() or line.startswith(b"#"):
            continue
        category, separator, value = line.partition(b"\t")
        if not separator:
            category, value = b"secret", category
        if category not in REPLACEMENTS or not value or b"\x00" in value or value in literals:
            raise ValueError(f"Invalid or duplicate sensitive.txt entry at line {line_number}")
        literals[value] = category
    return literals


def removed(path):
    return any(pattern.match(path) for pattern in PATH_RULES)


def private_ip(match, path):
    value = match[0]
    if value in ADDRESS_EXAMPLES.get(path, ()):
        return False
    try:
        address = ipaddress.ip_address(value.decode("ascii"))
    except ValueError:
        return False
    return not (address.is_loopback or address.is_unspecified or
                any(address in network for network in TEST_NETWORKS))


class Redactor:
    def __init__(self, literals):
        # P-8 used a whole-word, case-sensitive maintainer alias. Everything
        # else in the private inventory is an exact case-insensitive literal.
        self.literals = []
        for value in sorted(literals, key=len, reverse=True):
            category = literals[value]
            pattern = re.escape(value)
            if category == b"maintainer":
                pattern = rb"\b" + pattern + rb"\b"
            self.literals.append((re.compile(pattern, 0 if category == b"maintainer" else re.I),
                                  category, REPLACEMENTS[category]))

    def filename(self, filename):
        for pattern, category, replacement in self.literals:
            if category == b"launcher":
                filename = pattern.sub(replacement, filename)
        return filename

    def scrub(self, path, data):
        doc = not path or path.endswith((".md", ".html", ".svg", ".txt")) or path.startswith("docs/")
        data = data.replace(b"YUI_DISCORD", b"OWNER_DISCORD")
        for pattern, category, replacement in self.literals:
            if category == b"ip" and not doc:
                replacement = b"2001:db8::10" if b":" in pattern.pattern else b"192.0.2.10"
            data = pattern.sub(replacement, data)
        if b"\x00" in data:
            return data
        data = IP.sub(lambda match: self.ip_replacement(match, path, doc), data)
        data = PATTERNS["private host"].sub(b"vps.example.invalid", data)
        data = PATTERNS["personal path"].sub(b"<LOCAL_HOME>" if doc else b"__HOME__", data)
        data = PATTERNS["execution ID"].sub(b"<ORCA_ID>", data)
        data = PATTERNS["legacy runtime path"].sub(b".hub-local", data)
        data = PATTERNS["email"].sub(b"<EMAIL>" if doc else b"maintainer [at] example.invalid", data)
        data = PATTERNS["token pattern"].sub(b"<TOKEN>", data)
        if doc:
            for old, new in SCHOOL:
                data = data.replace(old.encode(), new.encode())
            data = re.sub(
                rb"(?im)^(.*?)(?<![A-Za-z0-9])([0-9]{17,20})(?![A-Za-z0-9])",
                lambda m: m[1] + (b"<APPLICATION_ID>" if b"application" in m[1].lower()
                                  else b"<USER_ID>" if b"user" in m[1].lower()
                                  else b"<GUILD_ID>" if b"guild" in m[1].lower() else b"<DISCORD_ID>"),
                data,
            )
        return PATTERNS["17–20 digit ID"].sub(b"<DISCORD_ID>", data)

    @staticmethod
    def ip_replacement(match, path, doc):
        if not private_ip(match, path):
            return match[0]
        if doc:
            return b"<VPS_IP>"
        return b"2001:db8::10" if b":" in match[0] else b"192.0.2.10"

    def findings(self, path, data):
        """Return rule names and line numbers only, including binary literal matches."""
        binary = b"\x00" in data
        for pattern, category, _ in self.literals:
            if binary and category == b"maintainer":
                continue
            for match in pattern.finditer(data):
                yield "private literal", data.count(b"\n", 0, match.start()) + 1
        if binary:
            return
        for name, pattern in PATTERNS.items():
            for match in pattern.finditer(data):
                # P-8 kept the legacy ignore entry so either local directory stays ignored.
                if name == "legacy runtime path" and not data.startswith(b"/", match.end()):
                    continue
                yield name, data.count(b"\n", 0, match.start()) + 1
        if b"gitleaks:allow" in data.lower():
            for line_no, line in enumerate(data.splitlines(), 1):
                if b"gitleaks:allow" in line.lower() and hashlib.sha256(line).hexdigest() != INLINE_MARKERS.get(path):
                    yield "unreviewed Gitleaks allow marker", line_no
        for match in IP.finditer(data):
            if private_ip(match, path):
                yield "IP address", data.count(b"\n", 0, match.start()) + 1


def from_environment():
    return Redactor(load_literals(Path(os.environ["HUB_PUBLISH_SENSITIVE"])))
