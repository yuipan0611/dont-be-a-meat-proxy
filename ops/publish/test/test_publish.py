import json
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "publish.sh"
AUTHOR = "Fixture Author <fixture@users.noreply.github.com>"
IP = "198.18.13.27"
ID = "341234567890123456"
TOKEN = "ghp_" + ("Q7Az" * 9)
SCANNER_TOKEN = "npm_" + ("A9bk" * 9)
PRIVATE = "private" + "-fixture-nonce"
EMAIL = "private-dev@example.net"


def run(*args, cwd=None):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True)


class PublishTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)
        self.config = self.root / "config"
        self.config.mkdir(mode=0o700)
        self.source = self.root / "private"
        self.origin = self.root / "public"
        self.source.mkdir()
        self.origin.mkdir()
        self.git(self.source, "init", "-b", "master")
        self.git(self.origin, "init", "-b", "main")
        self.git(self.source, "config", "user.name", "Private Dev")
        self.git(self.source, "config", "user.email", EMAIL)
        self.git(self.origin, "config", "user.name", "Fixture Author")
        self.git(self.origin, "config", "user.email", "fixture@users.noreply.github.com")
        for repo in (self.source, self.origin):
            (repo / "README.md").write_text("shared baseline\n")
            self.commit(repo, "baseline")
        (self.origin / "PUBLIC.md").write_text("portfolio introduction\n")
        # Minimal offline CI fixture. The workflow proves the candidate tests run.
        workflows = self.origin / ".github" / "workflows"
        workflows.mkdir(parents=True)
        (workflows / "ci.yml").write_text("""
jobs:
  node:
    strategy:
      matrix:
        include:
          - suite: fixture
            command: test -f README.md
    steps: []
""")
        self.commit(self.origin, "public packaging")
        self.public_base = self.git(self.origin, "rev-parse", "HEAD")
        self.state = {
            "origin": str(self.origin),
            "private_head": self.git(self.source, "rev-parse", "HEAD"),
            "public_head": self.public_base,
        }
        self.write_config("state.json", json.dumps(self.state))
        self.write_config("identity", AUTHOR + "\n")
        self.write_config("sensitive.txt", PRIVATE + "\n")

    def write_config(self, name, value):
        path = self.config / name
        path.write_text(value)
        path.chmod(0o600)

    def git(self, cwd, *args):
        result = run("git", "-C", str(cwd), *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def commit(self, cwd, message):
        self.git(cwd, "add", ".")
        self.git(cwd, "commit", "-m", message)

    def publish(self, command, work, *args, success=True):
        result = run(str(SCRIPT), command, "--source", str(self.source),
                     "--config-dir", str(self.config), "--work-dir", str(work), *args)
        output = result.stdout + result.stderr
        self.assertEqual(result.returncode == 0, success, output)
        for literal in (IP, ID, TOKEN, PRIVATE, EMAIL, SCANNER_TOKEN):
            self.assertNotIn(literal, output)
        return output

    def test_incremental_sanitizes_and_fast_forwards(self):
        (self.source / "README.md").write_text(f"shared baseline\n{IP} {ID} {TOKEN} {PRIVATE} {EMAIL}\n")
        (self.source / "spikes").mkdir()
        (self.source / "spikes" / "ignored.md").write_text(TOKEN)
        self.commit(self.source, f"remove private trail {PRIVATE}")
        # Merge on the private first-parent chain. Its net changes both belong in the mirror.
        self.git(self.source, "switch", "-c", "feature")
        (self.source / "feature.txt").write_text("feature from branch\n")
        self.commit(self.source, "feature")
        self.git(self.source, "switch", "master")
        self.git(self.source, "merge", "--no-ff", "feature", "-m", "merge feature")
        (self.source / "untracked.txt").write_text(PRIVATE)
        work = self.root / "candidate"
        self.publish("prepare", work)
        candidate = work / "candidate"
        self.assertEqual(self.git(candidate, "rev-list", "--count", f"{self.public_base}..HEAD"), "2")
        self.git(candidate, "merge-base", "--is-ancestor", self.public_base, "HEAD")
        self.assertEqual((candidate / "PUBLIC.md").read_text(), "portfolio introduction\n")
        self.assertEqual((candidate / "feature.txt").read_text(), "feature from branch\n")
        self.assertFalse((candidate / "spikes").exists())
        self.assertFalse((candidate / "untracked.txt").exists())
        text = (candidate / "README.md").read_text()
        for literal in (IP, ID, TOKEN, PRIVATE, EMAIL):
            self.assertNotIn(literal, text)
        self.assertEqual(self.git(candidate, "show", "-s", "--format=%an <%ae> / %cn <%ce>"),
                         f"{AUTHOR} / {AUTHOR}")
        self.publish("push", work, "--confirm", success=False)
        repeated = self.root / "repeated"
        self.publish("prepare", repeated)
        self.assertEqual(self.git(candidate, "rev-parse", "HEAD"),
                         self.git(repeated / "candidate", "rev-parse", "HEAD"))
        self.assertIn("0 findings", self.publish("verify", work))
        self.assertIn("Fast-forward", self.publish("diff", work))
        self.assertIn("Dry-run", self.publish("push", work))
        self.assertEqual(self.git(self.origin, "rev-parse", "HEAD"), self.public_base)
        self.assertEqual(json.loads((self.config / "state.json").read_text()), self.state)
        self.write_config("sensitive.txt", PRIVATE + "\n# changed after verify\n")
        self.assertIn("have not passed verify", self.publish("push", work, "--confirm", success=False))
        self.write_config("sensitive.txt", PRIVATE + "\n")
        # Model a fast-forward accepted before the local mapping update without a push.
        self.git(self.origin, "fetch", str(candidate), "main")
        self.git(self.origin, "merge", "--ff-only", "FETCH_HEAD")
        self.assertIn("saved the private-to-public mapping", self.publish("push", work, "--confirm"))
        advanced = self.git(self.origin, "rev-parse", "HEAD")
        (self.source / "next.txt").write_text("next private delta\n")
        self.commit(self.source, "next step")
        next_run = self.root / "next"
        self.publish("prepare", next_run)
        self.assertEqual(self.git(next_run / "candidate", "rev-parse", "HEAD^"), advanced)

    def test_verify_blocks_value_omitted_during_prepare_even_after_removal(self):
        self.write_config("sensitive.txt", "# omitted fixture for prepare\n")
        (self.source / "omitted.md").write_text(PRIVATE)
        self.commit(self.source, "add private fixture")
        (self.source / "omitted.md").unlink()
        self.commit(self.source, "remove private fixture from tip")
        work = self.root / "missed"
        self.publish("prepare", work)
        self.write_config("sensitive.txt", PRIVATE + "\n")
        failure = self.publish("verify", work, success=False)
        self.assertIn("omitted.md", failure)
        self.assertIn("private literal", failure)
        self.publish("push", work, "--confirm", success=False)

    def test_gitleaks_checks_commit_messages_from_the_tree_scan(self):
        (self.source / "ordinary.txt").write_text("ordinary change\n")
        self.commit(self.source, f"scanner-only secret {SCANNER_TOKEN}")
        work = self.root / "candidate"
        self.publish("prepare", work)
        self.publish("diff", work)
        failure = self.publish("verify", work, success=False)
        self.assertIn("Gitleaks dir: 1 findings", failure)
        self.assertIn("commit-messages/", failure)

    def test_verify_rejects_unreviewed_scanner_allow_marker(self):
        (self.source / "example.txt").write_text("unreviewed # gitleaks:allow\n")
        self.commit(self.source, "unreviewed marker")
        work = self.root / "candidate"
        self.publish("prepare", work)
        failure = self.publish("verify", work, success=False)
        self.assertIn("unreviewed Gitleaks allow marker", failure)
        self.assertIn("example.txt", failure)

    def test_remote_drift_blocks_diff_and_prepare(self):
        work = self.root / "candidate"
        self.publish("prepare", work)
        (self.origin / "PUBLIC.md").write_text("public change\n")
        self.commit(self.origin, "advance public independently")
        self.assertIn("Public HEAD", self.publish("diff", work, success=False))
        self.assertIn("Public HEAD", self.publish("prepare", self.root / "stale", success=False))


if __name__ == "__main__":
    unittest.main()
