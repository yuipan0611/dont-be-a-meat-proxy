import json
from pathlib import Path
import unittest
from report import label


class ReportTest(unittest.TestCase):
    def test_shared_fixtures(self):
        for case in json.loads(Path(__file__).with_name('fixtures.json').read_text()):
            with self.subTest(case=case):
                if case.get('invalid'):
                    with self.assertRaises(ValueError):
                        label(case['input'])
                else:
                    self.assertEqual(label(case['input']), case['label'])
