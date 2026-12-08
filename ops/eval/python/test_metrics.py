import itertools
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from metrics import calculate_metrics

ROOT = Path(__file__).resolve().parents[3]


def run(args, data=None, env=None):
    return subprocess.run(args, cwd=ROOT, input=data, text=True, capture_output=True,
                          env={**os.environ, 'EVAL_PROVIDER': 'fake', **(env or {})}, timeout=20)


def node(*args, env=None):
    return run(['node', 'ops/eval/eval-classify.mjs', *args], env=env)


def replay(raw):
    return run([sys.executable, 'ops/eval/python/metrics.py'], raw)


class MetricsTests(unittest.TestCase):
    def test_matrix_and_threshold_equivalence(self):
        labels = ('question', 'action')
        cells = list(itertools.product(labels, repeat=2))
        cases = []
        for counts in itertools.product(range(4), repeat=4):
            rows = [{'ground_truth': actual, 'prediction': predicted}
                    for (actual, predicted), count in zip(cells, counts) for _ in range(count)]
            cases.append({'results': rows, 'providerErrors': 0})
        for count, errors in [(4, 0), (5, 0), (5, 1), (5, 3)]:
            rows = [{'ground_truth': 'question', 'prediction': 'question'}] * count
            cases.append({'results': rows + [{'ground_truth': 'question', 'prediction': 'action'}],
                          'providerErrors': errors})
        script = """
import { calculateMetrics } from './ops/eval/eval-classify.mjs';
import { readFileSync } from 'node:fs';
console.log(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(c => {
  const m = calculateMetrics(c.results);
  return { ...m, providerErrors: c.providerErrors, passed: m.passed && c.providerErrors === 0 };
})));
"""
        oracle = run(['node', '--input-type=module', '-e', script], json.dumps(cases))
        self.assertEqual(oracle.returncode, 0, oracle.stderr)
        self.assertEqual([calculate_metrics(c) for c in cases], json.loads(oracle.stdout))

    def test_round_trip_and_legacy_json(self):
        exported, legacy = node('--metrics-input'), node('--json')
        self.assertEqual((exported.returncode, legacy.returncode), (0, 0))
        rows = json.loads(exported.stdout)['results']
        self.assertEqual(len(rows), 30)
        self.assertTrue(all(set(r) == {'ground_truth', 'prediction'} for r in rows))
        result = replay(exported.stdout)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), json.loads(legacy.stdout))

    def test_correct_fallback_does_not_hide_provider_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            fixture = Path(tmp) / 'one.jsonl'
            fixture.write_text('{"ground_truth":"action","text":"test"}')
            exported = node('--fixtures', str(fixture), '--metrics-input', env={
                'EVAL_PROVIDER': 'gemini-gateway', 'LLM_GATEWAY_URL': 'http://127.0.0.1',
                'LLM_GATEWAY_KEY_FILE': str(Path(tmp) / 'absent')})
        result = replay(exported.stdout)
        self.assertEqual((exported.returncode, result.returncode), (1, 1))
        metrics = json.loads(result.stdout)
        self.assertEqual((metrics['trueAction'], metrics['providerErrors'], metrics['passed']),
                         (1, 1, False))

    def test_malformed_input(self):
        for raw in ['{', '{"results":[],"metrics":{"providerErrors":1}}',
                    '{"results":[],"providerErrors":true}', '{"results":[],"providerErrors":NaN}',
                    '{"results":[],"results":[],"providerErrors":0}',
                    '{"results":[{"ground_truth":"queued","prediction":"action"}],"providerErrors":0}']:
            with self.subTest(raw=raw):
                result = replay(raw)
                self.assertEqual((result.returncode, result.stdout), (2, ''))
                self.assertIn('input invalid', result.stderr)

    def test_output_format_conflict(self):
        result = node('--metrics-input', '--json', env={'EVAL_PROVIDER': 'invalid'})
        self.assertEqual((result.returncode, result.stdout), (2, ''))
        self.assertIn('Choose one output format', result.stderr)
