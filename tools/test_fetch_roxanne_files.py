"""Offline tests for fetch_roxanne_files: candidate-path fallback, no network."""
import base64, io, json, pathlib, sys, tempfile, unittest, urllib.error
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import fetch_roxanne_files as f


def fake_opener(files):
    def opener(request):
        path = request.full_url.split('/contents/', 1)[1]
        if path not in files:
            raise urllib.error.HTTPError(request.full_url, 404, 'Not Found', {}, None)
        return io.BytesIO(json.dumps({'content': base64.b64encode(files[path]).decode()}).encode())
    return opener


class FetchTests(unittest.TestCase):
    def run_main(self, files, token='t'):
        with tempfile.TemporaryDirectory() as d:
            dst = pathlib.Path(d)
            code = f.main([dst], token, fake_opener(files))
            return code, {p.name: p.read_bytes() for p in dst.iterdir()}

    def test_current_repo_layout(self):
        code, out = self.run_main({'.github/workflows/persona.md': b'P', '.github/workflows/human.md': b'H'})
        self.assertEqual(code, 0)
        self.assertEqual(out['persona.md'], b'P')
        self.assertEqual(out['memory.md'], b'H')
        self.assertEqual(out['sync_token.txt'], b't')

    def test_app_written_memory_wins_over_human_block(self):
        _, out = self.run_main({'persona.md': b'P', 'memory.md': b'M', 'human.md': b'H'})
        self.assertEqual(out['memory.md'], b'M')

    def test_nothing_found_fails_loudly(self):
        code, out = self.run_main({})
        self.assertEqual(code, 1)
        self.assertNotIn('persona.md', out)

    def test_no_token_is_quiet_success(self):
        code, out = self.run_main({}, token='')
        self.assertEqual(code, 0)
        self.assertEqual(out, {})

    def test_multiple_destinations(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            f.main([pathlib.Path(a), pathlib.Path(b)], 't', fake_opener({'persona.md': b'P', 'memory.md': b'M'}))
            self.assertEqual((pathlib.Path(b) / 'persona.md').read_bytes(), b'P')

if __name__ == '__main__':
    unittest.main()
