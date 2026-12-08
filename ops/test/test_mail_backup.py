"""The daily backup uses verified Mail snapshots and retains healthy dumps on failure."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import struct
import subprocess
import tarfile
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]


class MailBackupTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        for name in ('data', 'backups', 'bin'):
            (self.root / name).mkdir()
        self.live = self.root / 'data/mail.sqlite3'
        self.snapshot = self.live.with_suffix('.sqlite3.bak')
        self.metadata = self.snapshot.with_suffix('.bak.meta.json')
        with closing(sqlite3.connect(self.snapshot)) as db, db:
            db.execute('CREATE TABLE messages (id INTEGER PRIMARY KEY)')
            db.execute('INSERT INTO messages VALUES (1201)')
        with closing(sqlite3.connect(self.live)) as db, db:
            db.execute('CREATE TABLE messages (id INTEGER PRIMARY KEY)')
            db.execute('INSERT INTO messages VALUES (1197)')
        self.env = {
            **os.environ,
            'PATH': f"{self.root / 'bin'}:{os.environ['PATH']}",
            'HUB_DATA_DIR': str(self.live.parent),
            'BACKUP_DIR': str(self.root / 'backups'),
            'HUB_STATE_DIR': str(self.root / 'absent'),
            'CADDY_SNIPPET': str(self.root / 'absent'),
            'CADDY_PRIVATE_DIR': str(self.root / 'absent'),
            'HUB_CLOCK_DIR': str(self.root / 'absent'),
            'HUB_BRIDGE_STATE_DIR': str(self.root / 'absent'),
            'HUB_BANKPROXY_STATE_DIR': str(self.root / 'absent'),
            'HUB_LLM_STATE_DIR': str(self.root / 'absent'),
            'HUB_MAIL_BACKUP_MODE': 'native',
            'HUB_PG_BACKUP': '0',
            'HUB_HINDSIGHT_BACKUP': '0',
        }
        # Run the actual ops/postgres wrapper with a deterministic Docker boundary.
        docker = self.root / 'bin/docker'
        docker.write_text("""#!/usr/bin/env bash
case " $* " in
  *" pg_dump "*" -d hub "*) echo 'hub fixture dump';;
  *" pg_dump "*" -d hindsight "*) echo 'hindsight fixture dump';;
  *" pg_restore --list "*)
    read -r dump
    [[ "$dump" == 'hub fixture dump' || "$dump" == 'hindsight fixture dump' ]] &&
      [[ "$dump" != "${FIXTURE_INVALID_DUMP:-none} fixture dump" ]];;
  *) exit 70;;
esac
""")
        docker.chmod(0o755)
        self.write_metadata()

    def write_metadata(self, age=1800):
        data = self.snapshot.read_bytes()
        self.metadata.write_text(json.dumps({
            'schema': 1,
            'schema_version': 1,
            'created_us': time.time_ns() // 1000 - age * 1_000_000,
            'integrity_kind': 'integrity_check',
            'integrity_verified': True,
            'snapshot_size_bytes': len(data),
            'snapshot_sha256': hashlib.sha256(data).hexdigest(),
        }))

    def append_orphan_page(self):
        data = bytearray(self.live.read_bytes())
        page_size = struct.unpack_from('>H', data, 16)[0]
        page_count = len(data) // page_size
        struct.pack_into('>I', data, 28, page_count + 1)
        self.live.write_bytes(data + bytes(page_size))
        with closing(sqlite3.connect(self.live)) as db:
            findings = db.execute('PRAGMA integrity_check').fetchall()
        self.assertIn((f'*** in database main ***\nPage {page_count + 1}: never used',), findings)

    def backup(self, **settings):
        return subprocess.run([str(ROOT / 'ops/backup')], env={**self.env, **settings},
                              capture_output=True, text=True)

    def artifact(self, partial=False):
        directory = self.root / 'backups'
        suffix = '.tar.gz.partial' if partial else '.tar.gz'
        archives = list(directory.glob(f'hub-backup-*{suffix}'))
        self.assertEqual(len(archives), 1)
        checksum = Path(f'{archives[0]}.sha256').read_text().split()
        self.assertEqual(checksum, [hashlib.sha256(archives[0].read_bytes()).hexdigest(), archives[0].name])
        return tarfile.open(archives[0])

    def test_native_snapshot_is_archived_when_live_has_orphan_pages(self):
        self.append_orphan_page()
        result = self.backup()
        self.assertEqual(result.returncode, 0, result.stderr)
        with self.artifact() as archive:
            actual = archive.extractfile('./mail-data/mail.sqlite3').read()
            self.assertEqual(actual, self.snapshot.read_bytes())
            manifest = json.load(archive.extractfile('./manifest.json'))
            self.assertEqual(manifest['status'], 'complete')
            self.assertEqual(manifest['database']['source'], 'native')
            self.assertEqual(manifest['database']['message_count'], 1)
            self.assertEqual(manifest['database']['snapshot_created_us'],
                             json.loads(self.metadata.read_text())['created_us'])

    def test_stale_native_snapshot_does_not_block_other_databases(self):
        self.write_metadata(age=7201)
        previous = self.root / 'backups/hub-backup-20000101-000000Z.tar.gz'
        previous.write_text('last complete archive')
        previous_time = time.time() - 10 * 86400
        os.utime(previous, (previous_time, previous_time))
        result = self.backup(HUB_PG_BACKUP='1', HUB_HINDSIGHT_BACKUP='1')
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('snapshot is stale', result.stderr)
        self.assertIn('Mail=failed PostgreSQL=ok Hindsight=ok', result.stdout)
        self.assertEqual(list(previous.parent.glob('hub-backup-*.tar.gz')), [previous])
        with self.artifact(partial=True) as archive:
            self.assertNotIn('./mail-data/mail.sqlite3', archive.getnames())
            self.assertEqual(archive.extractfile('./postgres/hub.dump').read(), b'hub fixture dump\n')
            self.assertEqual(archive.extractfile('./postgres/hindsight.dump').read(), b'hindsight fixture dump\n')
            manifest = json.load(archive.extractfile('./manifest.json'))
            self.assertEqual(manifest['status'], 'partial')
            self.assertEqual(manifest['database']['integrity_check'], 'failed')
            self.assertTrue(manifest['postgres']['present'])
            self.assertTrue(manifest['hindsight']['present'])

    def test_metadata_mismatch_cannot_fall_back_to_live(self):
        with closing(sqlite3.connect(self.snapshot)) as db, db:
            db.execute('UPDATE messages SET id = 1203')
        result = self.backup()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('snapshot hash mismatch', result.stderr)
        with self.artifact(partial=True) as archive:
            self.assertNotIn('./mail-data/mail.sqlite3', archive.getnames())

    def test_valid_metadata_does_not_override_full_sqlite_check(self):
        self.append_orphan_page()
        self.snapshot.write_bytes(self.live.read_bytes())
        self.write_metadata()
        result = self.backup()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('never used', result.stderr)
        with self.artifact(partial=True) as archive:
            self.assertNotIn('./mail-data/mail.sqlite3', archive.getnames())

    def test_native_snapshot_requires_mail_schema(self):
        with closing(sqlite3.connect(self.snapshot)) as db, db:
            db.execute('DROP TABLE messages')
        self.write_metadata()
        result = self.backup()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('messages table is missing', result.stderr)
        with self.artifact(partial=True) as archive:
            self.assertNotIn('./mail-data/mail.sqlite3', archive.getnames())

    def test_each_postgres_dump_is_independent_and_unverified_dump_is_excluded(self):
        for invalid, retained, failed_section, retained_section in (
            ('hub', 'hindsight', 'postgres', 'hindsight'),
            ('hindsight', 'hub', 'hindsight', 'postgres'),
        ):
            with self.subTest(invalid=invalid):
                result = self.backup(HUB_PG_BACKUP='1', HUB_HINDSIGHT_BACKUP='1',
                                     FIXTURE_INVALID_DUMP=invalid)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                with self.artifact(partial=True) as archive:
                    self.assertNotIn(f'./postgres/{invalid}.dump', archive.getnames())
                    self.assertEqual(archive.extractfile(f'./postgres/{retained}.dump').read(),
                                     f'{retained} fixture dump\n'.encode())
                    manifest = json.load(archive.extractfile('./manifest.json'))
                    self.assertEqual(manifest[failed_section]['status'], 'failed')
                    self.assertEqual(manifest[retained_section]['status'], 'ok')
                    self.assertIn('./mail-data/mail.sqlite3', archive.getnames())
                for file in (self.root / 'backups').iterdir():
                    file.unlink()

    def test_restore_refuses_partial_bundle(self):
        self.write_metadata(age=7201)
        result = self.backup()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        with self.artifact(partial=True) as archive:
            result = subprocess.run([str(ROOT / 'ops/restore'), '--backup', archive.name,
                                     '--verify-only'], env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('partial backup', result.stderr.lower())
