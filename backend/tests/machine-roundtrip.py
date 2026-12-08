"""Drive the distributed Python companion against an isolated APG HTTP fixture."""
from pathlib import Path
from hashlib import sha256
from http.cookiejar import CookieJar
import re
import sys
import tempfile
import threading
import urllib.parse
import urllib.request
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'machine'))
import apg_local as desk


def main():
    desk.CLOUD = sys.argv[1]
    code = sys.stdin.readline().strip()
    cloud = desk.Cloud()
    with tempfile.TemporaryDirectory() as directory:
        store = desk.Store(directory)
        request_id = str(uuid.uuid4())
        intake = {'requestId': request_id, 'firstName': 'Roundtrip', 'lastInitial': 'A', 'email': 'roundtrip@example.test', 'phone': '2125550111'}
        store.enqueue(intake)
        store.enqueue(intake)
        store = desk.Store(directory)
        store.pair(cloud, code)
        assert cloud.request('/api/machine/status', store.token()) == {'paired': True}
        # The first attempt is offline. The second commits remotely and loses its reply.
        for _ in range(2):
            try:
                store.sync(cloud)
                raise AssertionError('Expected the unavailable connection')
            except desk.DeskError as error:
                assert error.status == 503
            store = desk.Store(directory)
            with store.connection() as db:
                row = db.execute('SELECT id,state,next_try FROM queue').fetchone()
                assert row['id'] == request_id and row['state'] == 'retry' and row['next_try'] > 0
                db.execute('UPDATE queue SET next_try=0')  # Advance the retry timer in the fixture.
        store.sync(cloud)
        with store.connection() as db:
            row = db.execute('SELECT id,state,claim,attempts FROM queue').fetchone()
            assert row['id'] == request_id and row['state'] == 'synced' and row['attempts'] == 3
            assert row['claim'] is None and store.read(db, 'sync_at')
        assert len(store.directory_page('roundtrip@example.test', 0)) == 1
        library = desk.BlueprintCache(directory)
        library.sync(cloud)
        library.sync(cloud)
        catalog = library.snapshot()
        assert (len(catalog['sheets']), catalog['viewCount']) == (12, 36)
        assert all(sheet['key'] != 's12-coupe' for sheet in catalog['sheets'])
        assert len(list(library.directory.glob('*.png'))) == 36
        # Start a genuine local desk with the network unavailable, unlock it and read its PNGs.
        desk.CLOUD = 'http://127.0.0.1:1'
        desk.PORT = 0
        server = desk.DeskServer(store, cloud)
        desk.PORT = server.server_address[1]
        desk.LOCAL = f'http://127.0.0.1:{desk.PORT}'
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            browser = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(CookieJar()))
            locked = browser.open(desk.LOCAL).read().decode()
            csrf = re.search(r'name="csrf" value="([^"]+)"', locked)[1]
            payload = urllib.parse.urlencode({'csrf':csrf, 'code':store.issue_unlock()}).encode()
            browser.open(urllib.request.Request(desk.LOCAL + '/unlock', data=payload, headers={'Origin':desk.LOCAL})).read()
            index = browser.open(desk.LOCAL + '/blueprints').read().decode()
            assert '12 vehicles · 36 views on this PC' in index and 'Approved fixture' in index
            for item in catalog['sheets']:
                detail = browser.open(desk.LOCAL + '/blueprints/' + item['key']).read().decode()
                for view in item['views'].values():
                    path = '/blueprints/files/' + view['sha256'] + '.png'
                    assert path in detail
                    with browser.open(desk.LOCAL + path) as response:
                        assert response.headers.get_content_type() == 'image/png'
                        assert sha256(response.read()).hexdigest() == view['sha256']
        finally:
            server.shutdown()
            server.server_close()
            thread.join(3)


if __name__ == '__main__':
    main()
