import copy
from hashlib import sha256
from pathlib import Path
import tempfile
import threading
import unittest
import uuid
from unittest import mock

import apg_local as desk


class PublicDrawings:
    def __init__(self):
        self.pages = {}
        self.files = {}
        self.downloaded = []

    def item(self, key, angle, file):
        data = (Path(__file__).resolve().parents[1] / 'assets' / file).read_bytes()
        src = desk.BlueprintCache.view_path(key, angle)
        self.files[src] = data
        return {'key': key, 'caption': key + ' exterior', 'credit': 'Fixture attribution', 'views': {angle: {
            'src': src, 'sha256': sha256(data).hexdigest(), 'width': int.from_bytes(data[16:20], 'big'),
            'height': int.from_bytes(data[20:24], 'big'), 'mirror': angle == 'side'}}}

    def request(self, path):
        return self.pages[path]

    def public_png(self, path, limit):
        self.downloaded.append(path)
        return self.files[path]


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.cache = desk.BlueprintCache(self.temp.name)
        self.cloud = PublicDrawings()
        self.first = self.cloud.item('w202', 'side', 'w202-blueprint.png')
        self.second = self.cloud.item('bp-' + str(uuid.uuid4()), 'front', 'r170-front.png')
        self.cloud.pages['/api/blueprints/library?offset=0'] = {'blueprints': [self.first], 'nextOffset': None}

    def test_atomic_publication_reuses_and_repairs_content_addressed_drawings(self):
        self.cache.sync(self.cloud)
        first_src = self.first['views']['side']['src']
        self.assertEqual(self.cloud.downloaded, [first_src])
        self.cloud.pages['/api/blueprints/library?offset=0']['nextOffset'] = 1
        self.cloud.pages['/api/blueprints/library?offset=1'] = {'blueprints': [self.second], 'nextOffset': None}
        self.cache.sync(self.cloud)
        self.cache.sync(self.cloud)
        self.assertEqual(self.cloud.downloaded, [first_src, self.second['views']['front']['src']])
        data = self.cache.snapshot()
        self.assertEqual((len(data['sheets']), data['viewCount']), (2, 2))
        self.assertIn('class="mirrored"', self.cache.gallery('w202', 'unused'))
        self.assertIn('Fixture attribution', self.cache.gallery(self.second['key'], 'unused'))
        sha = self.first['views']['side']['sha256']
        (self.cache.directory / (sha + '.png')).write_bytes(b'damaged')
        self.cache.sync(self.cloud)
        self.assertEqual(self.cloud.downloaded[-1], first_src)
        self.assertEqual(self.cache.image(sha), self.cloud.files[first_src])
        self.cloud.pages['/api/blueprints/library?offset=0'] = {'blueprints': [self.second], 'nextOffset': None}
        self.cache.sync(self.cloud)
        self.assertIsNone(self.cache.image(sha))

    def test_incomplete_catalog_invalid_path_hash_or_dimensions_keep_previous_snapshot(self):
        self.cache.sync(self.cloud)
        previous = self.cache.index_file.read_bytes()
        for change in [{'src':'https://invalid.test/private'}, {'src':'/api/machine/accounts?offset=0'}, {'sha256':'a' * 64}, {'height':1}]:
            with self.subTest(change=change):
                bad = copy.deepcopy(self.second)
                bad['views']['front'].update(change)
                self.cloud.pages['/api/blueprints/library?offset=0'] = {'blueprints': [self.first, bad], 'nextOffset': None}
                with self.assertRaises(ValueError):
                    self.cache.sync(self.cloud)
                self.assertEqual(self.cache.index_file.read_bytes(), previous)
                self.assertEqual(len(list(self.cache.directory.glob('*.png'))), 1)
        self.assertFalse(any('invalid.test' in path or 'machine/accounts' in path for path in self.cloud.downloaded))
        self.cloud.pages['/api/blueprints/library?offset=0'] = {'blueprints': [self.second], 'nextOffset': 2}
        with self.assertRaises(KeyError):
            self.cache.sync(self.cloud)
        self.assertEqual(self.cache.index_file.read_bytes(), previous)
        self.assertEqual(len(list(self.cache.directory.glob('*.png'))), 1)
        self.assertEqual(len(list(self.cache.directory.glob('*.part'))), 0)

    def test_disk_budget_keeps_whole_sheets_and_reports_cutoff(self):
        self.cache.library_limit = len(self.cloud.files[self.first['views']['side']['src']])
        self.cloud.pages['/api/blueprints/library?offset=0']['blueprints'].append(self.second)
        self.cache.sync(self.cloud)
        data = self.cache.snapshot()
        self.assertTrue(data['limited'])
        self.assertEqual([s['key'] for s in data['sheets']], ['w202'])
        self.assertEqual(len(list(self.cache.directory.glob('*.png'))), 1)

    def test_slow_drawing_fetch_does_not_block_a_local_intake(self):
        waiting, release = threading.Event(), threading.Event()
        original = self.cloud.public_png
        def slow(path, limit):
            waiting.set()
            self.assertTrue(release.wait(5))
            return original(path, limit)
        self.cloud.public_png = slow
        store = desk.Store(self.temp.name)
        with mock.patch.object(desk, 'PORT', 0):
            server = desk.DeskServer(store, self.cloud)
        thread = threading.Thread(target=server.run_blueprints, daemon=True)
        thread.start()
        try:
            self.assertTrue(waiting.wait(3))
            saved = store.enqueue({'requestId':str(uuid.uuid4()), 'email':'private@example.test', 'firstName':'Intake', 'lastInitial':'F', 'phone':'2125550111'})
            with store.connection() as db:
                self.assertEqual(db.execute('SELECT state FROM queue WHERE id=?', (saved,)).fetchone()[0], 'pending')
        finally:
            server.stopping.set()
            server.blueprint_wake.set()
            release.set()
            thread.join(5)
            server.server_close()
        self.assertFalse(thread.is_alive())
        self.assertNotIn('private@example', server.blueprints.index_file.read_text())


if __name__ == '__main__':
    unittest.main()
