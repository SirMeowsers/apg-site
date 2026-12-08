import contextlib
import hashlib
import io
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock
import zipfile

import apg_local as desk
from package import package


class SetupTests(unittest.TestCase):
    def test_reproducible_package_has_only_installer_code_and_quick_start(self):
        payload = package()
        self.assertEqual(payload, package())
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(set(archive.namelist()), {'Setup APG Front Desk.cmd', 'install.ps1', 'apg_local.py', 'Quick Start.txt'})
            python = archive.read('apg_local.py')
            script = archive.read('install.ps1')
            self.assertIn(hashlib.sha256(python).hexdigest().upper().encode(), script)
            self.assertEqual(python, Path(desk.__file__).read_bytes().replace(b'\r\n', b'\n'))
            self.assertIn(b'\r\n', archive.read('Setup APG Front Desk.cmd'))
            for name in archive.namelist():
                data = archive.read(name)
                self.assertNotRegex(data, rb'-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|Bearer [A-Fa-f0-9]{64}\b|\b[A-Fa-f0-9]{48}\b')

    def test_repair_keeps_prior_pairing_without_asking_for_another_code(self):
        with tempfile.TemporaryDirectory() as directory:
            store = desk.Store(directory)
            store.pair(mock.Mock(**{'request.return_value': {'token': 'a1' * 32}}), 'b2' * 24)
            with mock.patch('sys.argv', ['apg_local.py', 'pair', '--if-needed', '--data-dir', directory]), \
                    mock.patch.object(desk.getpass, 'getpass', side_effect=AssertionError('unexpected re-pair')), \
                    contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(desk.main(), 0)
            reopened = desk.Store(directory)
            self.assertEqual((reopened.instance, reopened.token()), (store.instance, store.token()))

    def test_health_identifies_the_correct_profile_without_issuing_a_browser_session(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            owner, other = desk.Store(a), desk.Store(b)
            with mock.patch.object(desk, 'PORT', 0):
                server = desk.DeskServer(owner, None)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with mock.patch.object(desk, 'PORT', server.server_address[1]):
                    self.assertEqual(desk.local_service(owner), 'ready')
                    self.assertEqual(desk.local_service(other), 'other profile')
                    self.assertEqual(server.sessions, {})
                    with self.assertRaisesRegex(desk.DeskError, 'another Windows profile'):
                        desk.ensure_service(other)
                    with mock.patch.object(desk.subprocess, 'Popen', side_effect=AssertionError('duplicate service')):
                        desk.ensure_service(owner)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(3)

    def test_status_distinguishes_saved_pairing_from_a_live_check_and_hides_records(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(desk, 'local_service', return_value='ready'):
            store = desk.Store(directory)
            cloud = mock.Mock()
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(desk.connection_report(store, cloud, True), 1)
                cloud.request.assert_not_called()
                cloud.request.return_value = {'token': 'a1' * 32}
                store.pair(cloud, 'b2' * 24)
                cloud.request.reset_mock()
            store.enqueue({'requestId': str(desk.uuid.uuid4()), 'firstName': 'PrivateExample', 'lastInitial': 'C', 'phone': '2125550111', 'email': 'private@example.test'})
            cloud.request.return_value = {'paired': True}
            report = io.StringIO()
            with contextlib.redirect_stdout(report):
                self.assertEqual(desk.connection_report(store, cloud, True), 0)
            cloud.request.assert_called_once_with('/api/machine/status', 'a1' * 32)
            self.assertIn('Waiting to upload: 1', report.getvalue())
            self.assertNotRegex(report.getvalue(), 'a1' * 32 + '|PrivateExample|private@example|2125550111')
            cloud.request.side_effect = desk.DeskError(401, 'Pair this PC again')
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(desk.connection_report(store, cloud, True), 1)


if __name__ == '__main__':
    unittest.main()
