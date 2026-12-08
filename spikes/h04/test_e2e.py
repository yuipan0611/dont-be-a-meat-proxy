import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock

spec = importlib.util.spec_from_file_location('h04_e2e', Path(__file__).with_name('e2e_isolated.py'))
e2e = importlib.util.module_from_spec(spec)
spec.loader.exec_module(e2e)


class DriverTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.state = Path(self.tmp.name)
        self.scope = patch.object(e2e, 'STATE', str(self.state))
        self.scope.start()
        self.addCleanup(self.scope.stop)
        (self.state / 'hub.json').write_text(json.dumps({
            'url': 'http://127.0.0.1:18765/mcp/', 'token': 'synthetic-device-token',
            'senderTokens': {'BlueLake': 'synthetic-mac', 'RedStone': 'synthetic-win'},
            'clockAgent': 'SilverFox',
        }))

    def test_setup_wires_real_clock_and_project_mcp_without_inline_secrets(self):
        with contextlib.redirect_stdout(io.StringIO()):
            e2e.setup()
        for side in ['mac', 'win']:
            root = self.state / ('proj-' + side)
            self.assertEqual(json.loads((root / 'hub-client.json').read_text())['clock_agent'], 'SilverFox')
            mcp = json.loads((root / '.mcp.json').read_text())['mcpServers']['hub']
            self.assertEqual(mcp['url'], 'http://127.0.0.1:18765/mcp/')
            self.assertEqual(mcp['headers']['Authorization'], 'Bearer ${HUB_TOKEN}')
            git_root = e2e.subprocess.run(['git', 'rev-parse', '--show-toplevel'], cwd=root,
                                          text=True, capture_output=True)
            self.assertEqual(git_root.returncode, 0, git_root.stderr)
            self.assertEqual(Path(git_root.stdout.strip()).resolve(), root.resolve())

    def test_missing_start_times_out_without_claiming_session_is_up(self):
        proc = Mock()
        proc.poll.return_value = None
        proc.wait.return_value = 0
        output = io.StringIO()
        with patch.object(e2e.subprocess, 'Popen', return_value=proc), \
             patch.object(e2e.threading, 'Thread'), \
             patch.object(e2e.time, 'sleep'), \
             patch.object(e2e.time, 'monotonic', side_effect=[0, 61]), \
             patch.object(e2e, 'hooklog', return_value=[]), \
             contextlib.redirect_stdout(output):
            with self.assertRaisesRegex(RuntimeError, 'SessionStart.*60'):
                e2e.Session('mac')
        self.assertNotIn('session up', output.getvalue())
        proc.terminate.assert_called_once()


if __name__ == '__main__':
    unittest.main()
