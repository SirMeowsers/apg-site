"""APG front desk for ThugMachine. Python 3.10+, standard library only."""
import argparse
import contextlib
import ctypes
import datetime as dt
import getpass
import hashlib
import hmac
import html
import http.client
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser

CLOUD = os.environ.get('APG_CLOUD_ORIGIN', 'https://apg.example.invalid').rstrip('/')
HOST, PORT = '127.0.0.1', 8879
LOCAL = f'http://{HOST}:{PORT}'
FIELDS = ('email', 'firstName', 'lastInitial', 'phone', 'vehicle')
SESSION_SECONDS = 8 * 3600
SERVICE_PROTOCOL = 2


class DeskError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def timestamp():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')


def html_text(value):
    return html.escape(str(value if value is not None else ''), quote=True)


def digest(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def secret_bytes(data, protect):
    """Windows account-bound DPAPI. The non-Windows path uses owner-only files."""
    if os.name != 'nt':
        return data
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]

    source = ctypes.create_string_buffer(data)
    input_blob = Blob(len(data), ctypes.cast(source, ctypes.POINTER(ctypes.c_ubyte)))
    output_blob = Blob()
    library = ctypes.WinDLL('crypt32', use_last_error=True)
    method = library.CryptProtectData if protect else library.CryptUnprotectData
    method.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.POINTER(Blob), ctypes.c_void_p,
                       ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    method.restype = wintypes.BOOL
    if not method(ctypes.byref(input_blob), None, None, None, None, 1, ctypes.byref(output_blob)):
        raise RuntimeError('Windows could not access the protected credential for this user.')
    try:
        return ctypes.string_at(output_blob.data, output_blob.size)
    finally:
        free = ctypes.WinDLL('kernel32').LocalFree
        free.argtypes, free.restype = [ctypes.c_void_p], ctypes.c_void_p
        free(ctypes.cast(output_blob.data, ctypes.c_void_p))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Cloud:
    def __init__(self):
        self.opener = urllib.request.build_opener(NoRedirect())

    def request(self, path, token=None, data=None):
        headers = {'Accept': 'application/json', 'User-Agent': 'APG-Front-Desk/1'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        payload = None
        if data is not None:
            headers['Content-Type'] = 'application/json'
            payload = json.dumps(data, separators=(',', ':')).encode()
        try:
            req = urllib.request.Request(CLOUD + path, data=payload, headers=headers)
            with self.opener.open(req, timeout=12) as reply:
                raw = reply.read(4_194_305)
                if len(raw) > 4_194_304:
                    raise DeskError(502, 'The directory page exceeded the transfer limit.')
                result = json.loads(raw)
                if not isinstance(result, dict):
                    raise ValueError('Invalid response')
                return result
        except urllib.error.HTTPError as exc:
            messages = {400: 'APG rejected the intake fields.', 401: 'Pair this PC again from the APG owner account.',
                        403: 'APG declined this pairing or machine credential.', 409: 'This intake conflicts with a prior submission.',
                        422: 'APG could not use these client details.', 429: 'APG asked this desk to wait before retrying.'}
            raise DeskError(exc.code, messages.get(exc.code, 'APG could not complete this request.')) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError, ValueError):
            raise DeskError(503, 'APG is unreachable. Local intake and the last directory remain available.') from None

    def public_png(self, path, limit):
        req = urllib.request.Request(CLOUD + path, headers={'Accept': 'image/png', 'User-Agent': 'APG-Front-Desk/2'})
        try:
            with self.opener.open(req, timeout=12) as response:
                if response.headers.get_content_type() != 'image/png':
                    raise DeskError(502, 'APG did not return a PNG drawing.')
                data = response.read(limit + 1)
                if len(data) > limit:
                    raise DeskError(502, 'Drawing exceeds the local file limit.')
                return data
        except (OSError, http.client.HTTPException):
            raise DeskError(503, 'APG drawings are currently unavailable.') from None


class BlueprintCache:
    angles = ('side', 'front', 'rear', 'top')
    image_limit = 2 * 1024 * 1024
    library_limit = 64 * 1024 * 1024
    sheet_limit = 128
    index_limit = 2 * 1024 * 1024
    key_pattern = r'[a-z0-9][a-z0-9-]{0,63}'
    hash_pattern = r'[0-9a-f]{64}'

    def __init__(self, directory):
        self.directory = Path(directory) / 'blueprints'
        self.index_file = self.directory / 'index.json'
        self.message = ''

    def snapshot(self):
        try:
            with self.index_file.open('rb') as stream:
                raw = stream.read(self.index_limit + 1)
            if len(raw) <= self.index_limit:
                data = json.loads(raw)
                if isinstance(data, dict) and isinstance(data.get('sheets'), list) and isinstance(data.get('updated'), str):
                    return data
        except (OSError, ValueError):
            pass
        return {'updated': '', 'sheets': [], 'viewCount': 0, 'limited': False}

    def atomic_write(self, path, data):
        scratch = self.directory / ('.apg-' + uuid.uuid4().hex + '.part')
        try:
            with scratch.open('xb') as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(scratch, path)
        finally:
            scratch.unlink(missing_ok=True)

    @staticmethod
    def view_path(key, angle):
        if key.startswith('bp-'):
            try:
                ident = str(uuid.UUID(key[3:]))
            except ValueError:
                return None
            if ident != key[3:]:
                return None
            return f'/api/blueprints/assets/{ident}/{angle}.png'
        suffix = 'blueprint' if angle == 'side' else angle
        return f'/assets/{key}-{suffix}.png'

    def image(self, checksum):
        if not re.fullmatch(self.hash_pattern, checksum):
            raise ValueError('Invalid drawing checksum')
        path = self.directory / (checksum + '.png')
        try:
            with path.open('rb') as stream:
                data = stream.read(self.image_limit + 1)
        except FileNotFoundError:
            return None
        if len(data) > self.image_limit or hashlib.sha256(data).hexdigest() != checksum:
            return None
        return data

    def clean(self, keep):
        for path in self.directory.iterdir():
            orphan = re.fullmatch(self.hash_pattern + r'\.png', path.name) and path.stem not in keep
            if orphan or re.fullmatch(r'\.apg-[0-9a-f]{32}\.part', path.name):
                try:
                    path.unlink()
                except OSError:
                    pass  # A Windows browser may still have just switched snapshots.

    def sync(self, cloud):
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        previous = self.snapshot()
        keep = {view['sha256'] for item in previous['sheets'] for view in item['views'].values()}
        self.clean(keep)
        accepted, seen, sizes, verified = [], set(), {}, set()
        used = 0
        offset = 0
        limited = False
        self.message = 'Checking for new drawings.'
        try:
            while True:
                page = cloud.request(f'/api/blueprints/library?offset={offset}')
                batch = page.get('blueprints')
                if not isinstance(batch, list) or len(batch) > self.sheet_limit or 'nextOffset' not in page:
                    raise ValueError('Invalid catalog page')
                for item in batch:
                    if len(accepted) == self.sheet_limit:
                        limited = True
                        break
                    if not isinstance(item, dict):
                        raise ValueError('Invalid catalog item')
                    key, caption, views = item.get('key'), item.get('caption'), item.get('views')
                    if not isinstance(key, str) or not re.fullmatch(self.key_pattern, key) or not isinstance(caption, str) or not caption.strip():
                        raise ValueError('Invalid catalog identity')
                    if not isinstance(views, dict) or not views or set(views) - set(self.angles):
                        raise ValueError('Invalid catalog views')
                    if key in seen:
                        continue
                    entry = {'key': key, 'caption': caption[:300], 'views': {}}
                    for field in ('credit', 'sourceUrl', 'license', 'licenseUrl', 'variant', 'changes', 'notice'):
                        text = item.get(field)
                        if isinstance(text, str):
                            entry[field] = text[:1000]
                    for angle in self.angles:
                        if angle not in views:
                            continue
                        meta = views[angle]
                        if not isinstance(meta, dict):
                            raise ValueError('Invalid image metadata')
                        src, sha = meta.get('src'), meta.get('sha256')
                        if not isinstance(src, str) or src != self.view_path(key, angle) or not isinstance(sha, str) or not re.fullmatch(self.hash_pattern, sha):
                            raise ValueError('Invalid first-party image reference')
                        if sha not in verified:
                            data = self.image(sha)
                            existing = data is not None
                            if data is None:
                                data = cloud.public_png(src, self.image_limit)
                            if (not 45 <= len(data) <= self.image_limit or hashlib.sha256(data).hexdigest() != sha or
                                    data[:16] != b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' or data[-12:] != b'\x00\x00\x00\x00IEND\xaeB`\x82'):
                                raise ValueError('Image checksum or format mismatch')
                            width, height = int.from_bytes(data[16:20], 'big'), int.from_bytes(data[20:24], 'big')
                            if not (0 < width <= 16384 and 0 < height <= 16384 and width * height <= 32000000):
                                raise ValueError('Invalid image dimensions')
                            if used + len(data) > self.library_limit:
                                limited = True
                                break
                            if not existing:
                                self.atomic_write(self.directory / (sha + '.png'), data)
                            sizes[sha] = width, height
                            verified.add(sha)
                            used += len(data)
                        width, height = sizes[sha]
                        if meta.get('width', width) != width or meta.get('height', height) != height:
                            raise ValueError('Catalog dimensions differ from the image')
                        entry['views'][angle] = {'sha256': sha, 'width': width, 'height': height, 'mirror': meta.get('mirror') is True and angle == 'side'}
                    if limited:
                        break
                    accepted.append(entry)
                    seen.add(key)
                next_offset = page['nextOffset']
                if limited or next_offset is None:
                    break
                if not batch or type(next_offset) is not int or not offset < next_offset <= self.sheet_limit * 2:
                    raise ValueError('Invalid catalog continuation')
                offset = next_offset
            result = {'updated': timestamp(), 'sheets': accepted, 'viewCount': sum(len(item['views']) for item in accepted), 'limited': limited}
            data = json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode()
            if len(data) > self.index_limit:
                raise ValueError('Catalog size exceeds local capacity')
            self.atomic_write(self.index_file, data)
            keep = {view['sha256'] for item in accepted for view in item['views'].values()}
            self.message = 'Public drawings are up to date.'
        finally:
            self.clean(keep)

    def gallery(self, key, csrf):
        data = self.snapshot()
        sheets = data['sheets']
        home = '<p><a href="/">Front desk</a></p>'
        if not key:
            body = home + '<h1>Offline blueprint library</h1>'
            body += '<p>' + str(len(sheets)) + ' vehicles · ' + str(data['viewCount']) + ' views on this PC</p>'
            if data['updated']:
                body += '<p class="note">Updated ' + html_text(local_time(data['updated'])) + '.</p>'
            if self.message:
                body += '<p role="status">' + html_text(self.message) + '</p>'
            if data['limited']:
                body += '<p class="note">The local library reached its storage limit. The complete catalog is available online.</p>'
            if not sheets:
                body += '<p>Connect to APG to download the first set of drawings.</p>'
            body += button('/blueprints/refresh', csrf, 'Refresh drawings')
            body += '<ul>' + ''.join('<li><a href="/blueprints/' + html_text(item['key']) + '">' + html_text(item['caption']) + '</a></li>' for item in sheets) + '</ul>'
            return page('Offline blueprints', body)
        sheet = next((item for item in sheets if item['key'] == key), None)
        if not sheet:
            raise DeskError(404, 'This drawing is outside the local library.')
        body = '<p><a href="/blueprints">Blueprint library</a></p><h1>' + html_text(sheet['caption']) + '</h1><div class="drawings">'
        for angle, view in sheet['views'].items():
            label = angle.title() + ' view'
            orientation = ' class="mirrored"' if view.get('mirror') else ''
            body += '<figure><figcaption>' + label + '</figcaption><img' + orientation + ' src="/blueprints/files/' + html_text(view['sha256']) + '.png" alt="' + html_text(sheet['caption'] + ', ' + label) + '"></figure>'
        body += '</div>'
        for field in ('variant', 'credit', 'license', 'changes', 'notice'):
            if sheet.get(field):
                body += '<p>' + html_text(sheet[field]) + '</p>'
        for field, label in [('sourceUrl', 'Original source'), ('licenseUrl', 'License terms')]:
            value = sheet.get(field, '')
            if re.fullmatch(r'https?://[^\s<>]+', value, flags=re.I):
                body += '<p><a rel="noreferrer" href="' + html_text(value) + '">' + label + '</a></p>'
        return page(sheet['caption'], body)


class Store:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.path = self.directory / 'front-desk.sqlite3'
        with self.connection() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.executescript('''
                CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value BLOB NOT NULL);
                CREATE TABLE IF NOT EXISTS directory (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
                    state TEXT NOT NULL, vehicles TEXT NOT NULL, search TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS queue (
                    id TEXT PRIMARY KEY, payload TEXT NOT NULL, state TEXT NOT NULL, created TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0, next_try REAL NOT NULL DEFAULT 0,
                    message TEXT NOT NULL DEFAULT '', claim BLOB, claim_expires TEXT, account TEXT);
                CREATE INDEX IF NOT EXISTS queue_due ON queue(state,next_try);
            ''')
            db.execute("INSERT OR IGNORE INTO settings(key,value) VALUES('desk_instance',?)", (uuid.uuid4().hex,))
            self.instance = self.read(db, 'desk_instance')
        if os.name != 'nt':
            self.path.chmod(0o600)

    @contextlib.contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def put(db, key, value):
        db.execute('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', (key, value))

    @staticmethod
    def read(db, key, default=None):
        row = db.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
        return row[0] if row else default

    def token(self):
        with self.connection() as db:
            blob = self.read(db, 'machine_credential')
        return secret_bytes(blob, False).decode() if blob else None

    def pair(self, cloud, code):
        if not re.fullmatch(r'[0-9a-f]{48}', code):
            raise DeskError(400, 'Enter the machine pairing code from the APG owner page.')
        result = cloud.request('/api/machine/pair', data={'code': code})
        token = result.get('token')
        if not isinstance(token, str) or not re.fullmatch(r'[0-9a-f]{64}', token):
            raise DeskError(502, 'APG did not confirm pairing. Generate a new pairing code and retry.')
        with self.connection() as db:
            self.put(db, 'machine_credential', secret_bytes(token.encode(), True))
            self.put(db, 'sync_message', 'Paired. Waiting for the first sync.')
            db.execute("UPDATE queue SET next_try=0 WHERE state='retry'")

    def issue_unlock(self):
        alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
        code = ''.join(secrets.choice(alphabet) for _ in range(12))
        with self.connection() as db:
            self.put(db, 'unlock_hash', digest(code))
            self.put(db, 'unlock_until', str(time.time() + 900))
            self.put(db, 'unlock_attempts', '0')
        return code[:4] + '-' + code[4:8] + '-' + code[8:]

    def unlock(self, guess):
        code = re.sub(r'[\s-]', '', guess).upper()
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            expected = self.read(db, 'unlock_hash', '')
            expires = float(self.read(db, 'unlock_until', '0'))
            attempts = int(self.read(db, 'unlock_attempts', '0'))
            if not expected or time.time() >= expires or attempts >= 8:
                return False
            if not hmac.compare_digest(expected, digest(code)):
                self.put(db, 'unlock_attempts', str(attempts + 1))
                return False
            db.execute("DELETE FROM settings WHERE key IN ('unlock_hash','unlock_until','unlock_attempts')")
            return True

    def enqueue(self, values):
        item_id = values.get('requestId', '')
        try:
            if str(uuid.UUID(item_id, version=4)) != item_id:
                raise ValueError
        except (ValueError, AttributeError, TypeError):
            raise DeskError(400, 'Reload the intake form and try again.') from None
        item = {key: str(values.get(key, '')).strip() for key in FIELDS}
        item['email'] = item['email'].lower()
        item['lastInitial'] = item['lastInitial'].rstrip('.').upper()
        if not re.fullmatch(r'[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+', item['email']) or len(item['email']) > 254:
            raise DeskError(400, 'Enter a valid client email address.')
        if not item['firstName'] or len(item['firstName']) > 60 or '@' in item['firstName'] or len(item['lastInitial']) != 1 or not item['lastInitial'].isalpha():
            raise DeskError(400, 'Enter the first name and one letter for the last initial.')
        digits = re.sub(r'[^0-9]', '', item['phone'])
        if not 7 <= len(digits) <= 15 or len(item['phone']) > 40 or not re.fullmatch(r'[+0-9() .\-]+', item['phone']):
            raise DeskError(400, 'Enter a phone number including the area code.')
        if len(item['vehicle']) > 160:
            raise DeskError(400, 'Use a shorter vehicle description.')
        item['requestId'] = item_id
        payload = json.dumps(item, ensure_ascii=False, separators=(',', ':'))
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            previous = db.execute('SELECT payload FROM queue WHERE id=?', (item_id,)).fetchone()
            if previous and previous['payload'] != payload:
                raise DeskError(409, 'This intake was already saved. Open a new form to add another client.')
            if not previous:
                prior = values.get('supersedes','')
                if prior:
                    changed = db.execute("UPDATE queue SET state='corrected' WHERE id=? AND state='failed'",(prior,)).rowcount
                    if not changed:
                        raise DeskError(409,'This intake has already been corrected or is ready to retry.')
                db.execute("INSERT INTO queue(id,payload,state,created) VALUES(?,?,'pending',?)", (item_id, payload, timestamp()))
        return item_id

    def directory_page(self, query, offset):
        with self.connection() as db:
            return list(db.execute('SELECT name,email,phone,state,vehicles FROM directory WHERE instr(search,?)>0 ORDER BY name COLLATE NOCASE,id LIMIT 26 OFFSET ?', (query.strip().casefold(), offset)))

    def replace_directory(self, cloud, token):
        # TEMP storage keeps the live directory readable and leaves the queue writeable between pages.
        with self.connection() as db:
            db.execute('CREATE TEMP TABLE incoming AS SELECT * FROM directory WHERE 0')
            db.execute('CREATE UNIQUE INDEX temp.incoming_ids ON incoming(id)')
            offset = 0
            while True:
                data = cloud.request(f'/api/machine/accounts?offset={offset}', token)
                accounts, next_offset = data.get('accounts'), data.get('nextOffset')
                if not isinstance(accounts, list) or 'nextOffset' not in data:
                    raise DeskError(502, 'The APG directory did not return a complete page.')
                for account in accounts:
                    if not isinstance(account, dict) or not isinstance(account.get('id'), str) or not account['id']:
                        raise DeskError(502, 'A directory record was incomplete. The previous copy was kept.')
                    name = str(account.get('displayName') or (str(account.get('firstName') or '') + ' ' + str(account.get('lastInitial') or '')).strip() or 'Client account')
                    email, phone, state = (str(account.get(k) or '') for k in ('email','phone','state'))
                    vehicles = account.get('vehicles')
                    if not isinstance(vehicles, list) or not all(isinstance(v, str) for v in vehicles):
                        raise DeskError(502, 'An APG vehicle list was incomplete. The previous copy was kept.')
                    searchable = ' '.join([name,email,phone,re.sub(r'[^0-9]', '', phone),*vehicles]).casefold()
                    try:
                        db.execute('INSERT INTO incoming VALUES(?,?,?,?,?,?,?)', (account['id'], name, email, phone, state, json.dumps(vehicles,ensure_ascii=False), searchable))
                    except sqlite3.IntegrityError:
                        raise DeskError(503, 'The APG directory changed during import. It will be retried.') from None
                db.commit()
                if next_offset is None:
                    break
                if type(next_offset) is not int or next_offset <= offset or next_offset > 9_999_999:
                    raise DeskError(502, 'APG returned an invalid directory page. The previous copy was kept.')
                offset = next_offset
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM directory')
            db.execute('INSERT INTO directory SELECT * FROM incoming')
            self.put(db, 'directory_at', timestamp())

    def send_pending(self, cloud, token):
        with self.connection() as db:
            items = list(db.execute("SELECT id,payload,attempts FROM queue WHERE state IN ('pending','retry') AND next_try<=? ORDER BY created,id LIMIT 50", (time.time(),)))
        for item in items:
            values = json.loads(item['payload'])
            try:
                result = cloud.request('/api/machine/intakes', token, values)
                account = result.get('account')
                if not isinstance(account, dict) or not account.get('id') or str(account.get('email') or '').lower() != values['email']:
                    raise DeskError(502, 'APG did not confirm this client. The same intake will retry.')
                code, expires = result.get('claimCode'), result.get('claimExpires')
                if code is not None and (not isinstance(code, str) or not re.fullmatch(r'[a-f0-9]{32}', code) or not valid_expiration(expires)):
                    raise DeskError(502, 'APG returned incomplete claim details. The intake will retry.')
                protected = secret_bytes(code.encode(), True) if code else None
                if code:
                    message = 'Account created. Give the client their claim slip.'
                elif account.get('state') == 'pending':
                    message = 'Account on file. Issue a replacement claim slip in the online front desk if needed.'
                else:
                    message = 'Account on file. The client can sign in to their APG Garage.'
                with self.connection() as db:
                    db.execute("UPDATE queue SET state='synced',message=?,claim=?,claim_expires=?,account=?,attempts=attempts+1 WHERE id=?", (message, protected, expires, str(account['id']), item['id']))
            except DeskError as error:
                permanent = error.status in (400, 409, 422)
                delay = min(600, 10 * 2 ** min(item['attempts'], 6))
                with self.connection() as db:
                    db.execute('UPDATE queue SET state=?,message=?,next_try=?,attempts=attempts+1 WHERE id=?', ('failed' if permanent else 'retry', str(error), time.time() + delay, item['id']))
                if not permanent:
                    raise

    def sync(self, cloud):
        token = self.token()
        if not token:
            raise DeskError(401, 'Local only. Pair this PC to sync its directory and queued intakes.')
        self.send_pending(cloud, token)
        self.replace_directory(cloud, token)
        cloud.request('/api/machine/checkin', token, {})
        with self.connection() as db:
            self.put(db, 'sync_at', timestamp())
            self.put(db, 'sync_message', 'Connected to APG.')
            db.execute("UPDATE queue SET claim=NULL,claim_expires=NULL,message='Claim code expired. APG staff can issue a replacement in the online front desk.' WHERE claim IS NOT NULL AND julianday(claim_expires)<=julianday('now')")
            db.execute("DELETE FROM queue WHERE state='synced' AND julianday(created)<julianday('now','-30 days')")


def valid_expiration(value):
    try:
        return dt.datetime.fromisoformat(str(value).replace('Z','+00:00')).tzinfo is not None
    except ValueError:
        return False

STYLE = '''
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#11110f;color:#ece6dc;font:16px/1.5 Arial,Helvetica,sans-serif}main{max-width:1020px;margin:auto;padding:30px clamp(16px,5vw,54px) 65px}h1,h2{font-family:Georgia,serif;font-weight:400;line-height:1.1}h1{font-size:clamp(36px,7vw,62px);margin:17px 0}h2{font-size:29px;margin:0 0 16px}section{border-top:1px solid #514b42;margin-top:28px;padding-top:24px}a{color:#ffa26c}p{max-width:70ch}label{display:block;font-size:14px}input,button{background:#272520;color:#f4ede3;border:1px solid #686154;border-radius:4px;min-height:42px;font:inherit;padding:9px 12px}input{display:block;width:100%;margin:5px 0 13px}button{cursor:pointer}.primary{background:#ff6a1a;color:#18110c;border-color:#ff6a1a;font-weight:700}button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #ff8c4a;outline-offset:3px}.bar,.actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px}.bar{justify-content:space-between}.fields{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}.note{color:#c2b9ac;font-size:14px}.notice{border-left:3px solid #ff782a;padding:8px 13px}.entry{border-bottom:1px solid #3e3932;padding:16px 0;overflow-wrap:anywhere}.entry p{margin:3px 0}.actions{margin:10px 0}.code{font-size:clamp(19px,3vw,28px);overflow-wrap:anywhere;user-select:all}small{color:#c1b8ab}@media(max-width:560px){.fields{grid-template-columns:1fr}main{padding-top:18px}}@media print{body{background:white;color:black}body:not(.slip) main,.slip .actions{display:none}.slip .note{color:#333}.slip main{padding:0}.code{color:black}}
.drawings{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(235px,100%),1fr));gap:14px}.drawings figure{margin:0;padding:12px;border:1px solid #514b42}.drawings figcaption{margin-bottom:8px;font-weight:bold}.drawings img{display:block;width:100%;height:235px;object-fit:contain;background:white}.drawings .mirrored{transform:scaleX(-1)}
'''


def page(title, body, slip=False):
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<meta name="robots" content="noindex,nofollow"><title>' + html_text(title) + ' · APG local</title><style>' + STYLE +
            '</style></head><body' + (' class="slip"' if slip else '') + '><main>' + body + '</main></body></html>')


def hidden(name, value):
    return '<input type="hidden" name="' + html_text(name) + '" value="' + html_text(value) + '">'


def form(path, csrf, contents, css=''):
    return '<form method="post" action="' + path + '" class="' + css + '">' + hidden('csrf', csrf) + contents + '</form>'


def button(path, csrf, label, values=None):
    inputs = ''.join(hidden(k, v) for k,v in (values or {}).items())
    return form(path, csrf, inputs + '<button type="submit">' + html_text(label) + '</button>')


def local_time(value):
    if not valid_expiration(value):
        return 'Awaiting first sync'
    return dt.datetime.fromisoformat(value.replace('Z','+00:00')).astimezone().strftime('%b %d, %Y %I:%M %p %Z')


def intake_form(csrf, values=None, supersedes=''):
    values = values or {}
    properties = [('firstName','First name','text',60), ('lastInitial','Last initial','text',2),
                  ('email','Email','email',254), ('phone','Phone','tel',40), ('vehicle','Vehicle (optional)','text',160)]
    fields = ''
    for name,label,kind,size in properties:
        fields += (f'<label>{label}<input name="{name}" type="{kind}" maxlength="{size}"' +
                   (' required' if name != 'vehicle' else '') + ' autocomplete="off" value="' + html_text(values.get(name,'')) + '"></label>')
    body = hidden('requestId', values.get('requestId') or uuid.uuid4()) + hidden('supersedes', supersedes)
    body += '<div class="fields">' + fields + '</div><button type="submit" class="primary">Save intake on this PC</button>'
    return form('/intakes',csrf,body)


def dashboard(store, csrf, query='', offset=0, queue_offset=0, notice=''):
    E = html_text
    with store.connection() as db:
        sync = store.read(db,'sync_message','The desk has not synced yet.')
        directory_at = store.read(db,'directory_at')
        pending = db.execute("SELECT count(*) FROM queue WHERE state IN ('pending','retry','failed')").fetchone()[0]
        rows = list(db.execute("SELECT id,payload,state,message,claim IS NOT NULL AS has_claim,claim_expires FROM queue WHERE state!='corrected' ORDER BY created DESC,rowid DESC LIMIT 21 OFFSET ?", (queue_offset,)))
    body = '<div class="bar"><strong>Arturo’s Performance Garage</strong>' + button('/lock',csrf,'Lock desk') + '</div><h1>ThugMachine front desk</h1>'
    if notice:
        body += '<p class="notice" role="status">' + E(notice) + '</p>'
    body += '<p>' + E(sync) + '</p><p class="note">Directory updated ' + E(local_time(directory_at)) + ' · ' + str(pending) + ' intakes awaiting confirmation</p>'
    body += button('/sync',csrf,'Sync now') + '<p><a href="/blueprints">Offline blueprint library</a></p><section><h2>Walk-in intake</h2>' + intake_form(csrf) + '</section>'
    body += '<section><h2>Local directory</h2>' + form('/find',csrf,'<label>Search by name, email, phone or vehicle<input type="search" name="q" maxlength="160" value="' + E(query) + '"></label><button>Search</button>')
    accounts = store.directory_page(query, offset)
    states = {'active':'Active','pending':'Awaiting claim','legacy':'Earlier record'}
    if not accounts:
        body += '<p class="note">' + ('No local accounts match this search.' if query else 'No accounts in the local directory yet.') + '</p>'
    for account in accounts[:25]:
        contact = ' · '.join(x for x in (account['email'],account['phone']) if x)
        cars = ' · '.join(json.loads(account['vehicles']))
        body += '<article class="entry"><strong>' + E(account['name']) + '</strong> · ' + E(states.get(account['state'],account['state']))
        if contact:
            body += '<p>' + E(contact) + '</p>'
        if cars:
            body += '<p class="note">' + E(cars) + '</p>'
        body += '</article>'
    body += '<div class="actions">'
    if offset:
        body += button('/find',csrf,'Previous accounts',{'q':query,'offset':max(0,offset-25)})
    if len(accounts)>25:
        body += button('/find',csrf,'More accounts',{'q':query,'offset':offset+25})
    body += '</div></section><section><h2>Intake queue</h2>'
    if not rows:
        body += '<p class="note">No intakes on this PC yet.</p>'
    for row in rows[:20]:
        data = json.loads(row['payload'])
        name = data['firstName'] + ' ' + data['lastInitial'] + '.'
        state = {'pending':'Queued on this PC','retry':'Waiting to retry','failed':'Needs attention','synced':'Confirmed by APG'}[row['state']]
        body += '<article class="entry"><strong>' + E(name) + '</strong> · ' + E(state) + '<p>' + E(data['email']) + '</p>'
        if row['message']:
            body += '<p class="note">' + E(row['message']) + '</p>'
        body += '<div class="actions">'
        if row['state'] in ('retry','failed'):
            body += button('/retry',csrf,'Retry saved intake',{'id':row['id']})
        if row['state']=='failed':
            body += button('/correct',csrf,'Correct intake',{'id':row['id']})
        if row['has_claim'] and valid_expiration(row['claim_expires']) and dt.datetime.fromisoformat(row['claim_expires'].replace('Z','+00:00')).timestamp() > time.time():
            body += button('/claim',csrf,'Open client claim slip',{'id':row['id']})
        body += '</div></article>'
    body += '<div class="actions">'
    if queue_offset:
        body += button('/find',csrf,'Previous intakes',{'q':query,'offset':offset,'queueOffset':max(0,queue_offset-20)})
    if len(rows)>20:
        body += button('/find',csrf,'More intakes',{'q':query,'offset':offset,'queueOffset':queue_offset+20})
    return page('Front desk',body + '</div></section>')


class DeskServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, store, cloud):
        self.store, self.cloud = store, cloud
        self.blueprints = BlueprintCache(store.directory)
        self.blueprint_wake = threading.Event()
        self.sessions, self.session_lock = {}, threading.Lock()
        self.wake, self.stopping = threading.Event(), threading.Event()
        super().__init__((HOST,PORT), DeskHandler)

    def session(self, raw=None, authenticated=False):
        now = time.time()
        with self.session_lock:
            if len(self.sessions)>1024:
                self.sessions = {k:v for k,v in self.sessions.items() if v['expires']>now}
            current = self.sessions.get(digest(raw)) if raw else None
            if current and current['expires']>now:
                return raw,current
            if raw:
                self.sessions.pop(digest(raw),None)
            if len(self.sessions)>=1024:
                raise DeskError(429,'Too many open desk sessions. Try again later.')
            key=secrets.token_urlsafe(32)
            current={'csrf':secrets.token_urlsafe(24),'user':authenticated,'expires':now+(SESSION_SECONDS if authenticated else 900),'notice':''}
            self.sessions[digest(key)]=current
            return key,current

    def discard(self,key):
        with self.session_lock:
            self.sessions.pop(digest(key),None)

    def run_sync(self):
        while not self.stopping.is_set():
            self.wake.clear()
            try:
                self.store.sync(self.cloud)
            except (DeskError,sqlite3.Error,RuntimeError) as exc:
                message = str(exc) if isinstance(exc,DeskError) else 'Local sync paused. Check the Windows account and local storage.'
                try:
                    with self.store.connection() as db:
                        self.store.put(db,'sync_message',message)
                except sqlite3.Error:
                    pass
            self.wake.wait(60)

    def run_blueprints(self):
        while not self.stopping.is_set():
            self.blueprint_wake.clear()
            try:
                self.blueprints.sync(self.cloud)
                delay = 3600
            except (DeskError, OSError, ValueError, TypeError, KeyError, http.client.HTTPException):
                self.blueprints.message = 'Drawing refresh paused. The previous library is available. APG will retry automatically.'
                delay = 60
            self.blueprint_wake.wait(delay)


class DeskHandler(BaseHTTPRequestHandler):
    server_version='APGDesk'
    sys_version=''

    def setup(self):
        super().setup()
        self.connection.settimeout(12)

    def log_message(self, *args):
        pass  # Client details and passwords never go to HTTP access logs.

    def send(self,status,document='',cookie=None,redirect=False,content_type='text/html; charset=utf-8'):
        raw=document if isinstance(document, bytes) else document.encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type',content_type)
        self.send_header('Content-Length',str(len(raw)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        if cookie:
            self.send_header('Set-Cookie',f'apg_desk={cookie}; Path=/; HttpOnly; SameSite=Strict')
        if redirect:
            self.send_header('Location','/')
        self.end_headers()
        if raw:
            self.wfile.write(raw)

    def check_host(self):
        if self.headers.get_all('Host') != [f'{HOST}:{PORT}'] or self.headers.get('Sec-Fetch-Site') == 'cross-site':
            raise DeskError(403,'Open the local desk from the APG Front Desk shortcut.')

    def current(self):
        jar=cookies.SimpleCookie()
        try:
            jar.load(self.headers.get('Cookie',''))
        except cookies.CookieError:
            pass
        val=jar['apg_desk'].value if 'apg_desk' in jar else None
        return self.server.session(val)

    def locked_page(self,csrf,message=''):
        body='<h1>Unlock the local desk</h1><p>Open the APG Front Desk shortcut under your Windows account to get a one-time desk code.</p>'
        if message:
            body+='<p class="notice" role="status">'+html_text(message)+'</p>'
        return page('Unlock desk',body+form('/unlock',csrf,'<label>Desk code<input type="password" name="code" autocomplete="off" maxlength="32" required autofocus></label><button class="primary">Unlock</button>'))

    def do_GET(self):
        try:
            self.check_host()
            if self.path == '/health':
                info = {'service': 'apg-front-desk-dev', 'protocol': SERVICE_PROTOCOL, 'instance': self.server.store.instance}
                self.send(200, json.dumps(info), content_type='application/json')
                return
            if self.path == '/blueprints' or self.path.startswith('/blueprints/'):
                key, session = self.current()
                if not session['user']:
                    self.send(401, self.locked_page(session['csrf'], 'Unlock the local desk to view drawings.'), key)
                    return
                link = re.fullmatch(r'/blueprints/files/([0-9a-f]{64})\.png', self.path)
                if link:
                    data = self.server.blueprints.image(link[1])
                    if data is None:
                        raise DeskError(404, 'This drawing is unavailable on this PC.')
                    self.send(200, data, content_type='image/png')
                else:
                    name = self.path.removeprefix('/blueprints').removeprefix('/')
                    self.send(200, self.server.blueprints.gallery(name, session['csrf']), key)
                return
            if self.path != '/':
                raise DeskError(404,'Page not found.')
            key,session=self.current()
            notice=session.pop('notice','')
            doc=dashboard(self.server.store,session['csrf'],notice=notice) if session['user'] else self.locked_page(session['csrf'])
            self.send(200,doc,key)
        except DeskError as error:
            self.error_page(error)
        except (sqlite3.Error,RuntimeError):
            self.error_page(DeskError(503,'The local desk could not read its storage.'))

    def error_page(self,error):
        self.send(error.status,page('Front desk', '<h1>Front desk</h1><p>'+html_text(error)+'</p><p><a href="/">Return to local desk</a></p>'))

    def posted_fields(self):
        if self.headers.get_all('Origin') != [LOCAL]:
            raise DeskError(403,'Use a form on the local APG desk.')
        if self.headers.get_content_type()!='application/x-www-form-urlencoded' or self.headers.get('Transfer-Encoding'):
            raise DeskError(415,'Use the local desk form.')
        sizes=self.headers.get_all('Content-Length') or []
        if len(sizes)!=1 or not re.fullmatch(r'[0-9]{1,5}',sizes[0]) or int(sizes[0])>8192:
            raise DeskError(413,'The form is too large.')
        try:
            body=self.rfile.read(int(sizes[0])).decode('utf-8')
            pairs=urllib.parse.parse_qsl(body,keep_blank_values=True,max_num_fields=16,encoding='utf-8',errors='strict')
        except (ValueError,UnicodeError):
            raise DeskError(400,'Invalid form content.') from None
        fields=dict(pairs)
        if len(fields)!=len(pairs):
            raise DeskError(400,'Invalid repeated fields.')
        return fields

    def do_POST(self):
        try:
            self.check_host()
            fields=self.posted_fields()
            key,session=self.current()
            if not hmac.compare_digest(session['csrf'].encode(),fields.get('csrf','').encode()):
                raise DeskError(403,'Your desk form expired. Reload the local desk and retry.')
            store,csrf=self.server.store,session['csrf']
            if self.path=='/unlock':
                if not store.unlock(fields.get('code','')):
                    self.send(403,self.locked_page(csrf,'Incorrect or expired desk code.'),key)
                    return
                self.server.discard(key)
                new_key,_=self.server.session(authenticated=True)
                self.send(303,cookie=new_key,redirect=True)
                return
            if not session['user']:
                raise DeskError(401,'Unlock the local desk first.')
            if self.path == '/blueprints/refresh':
                self.server.blueprint_wake.set()
                self.send(200, self.server.blueprints.gallery('', csrf), key)
                return
            if self.path=='/lock':
                self.server.discard(key)
                self.send(303,cookie='locked',redirect=True)
                return
            if self.path=='/find':
                offset,queue_offset=fields.get('offset','0'),fields.get('queueOffset','0')
                if not re.fullmatch(r'\d{1,7}',offset) or not re.fullmatch(r'\d{1,7}',queue_offset):
                    raise DeskError(400,'Invalid directory page.')
                self.send(200,dashboard(store,csrf,fields.get('q','')[:160],int(offset),int(queue_offset)))
                return
            if self.path=='/intakes':
                try:
                    store.enqueue(fields)
                except DeskError as exc:
                    if exc.status!=400:
                        raise
                    self.send(400,page('Walk-in intake','<h1>Walk-in intake</h1><p class="notice">'+html_text(exc)+'</p>'+intake_form(csrf,fields,fields.get('supersedes',''))))
                    return
                session['notice']='Intake saved on this PC. The queue shows when APG confirms it.'
            elif self.path=='/sync':
                with store.connection() as db:
                    db.execute("UPDATE queue SET next_try=0 WHERE state='retry'")
                session['notice']='Sync requested.'
            elif self.path in ('/retry','/correct','/claim','/delivered'):
                item_id=fields.get('id','')
                with store.connection() as db:
                    row=db.execute('SELECT * FROM queue WHERE id=?',(item_id,)).fetchone()
                    if not row:
                        raise DeskError(404,'Intake not found.')
                    data=json.loads(row['payload'])
                    if self.path=='/correct':
                        if row['state']!='failed':
                            raise DeskError(409,'Only a rejected intake can be corrected.')
                        data['requestId']=str(uuid.uuid4())
                        self.send(200,page('Correct intake','<h1>Correct intake</h1>'+intake_form(csrf,data,item_id)))
                        return
                    if self.path=='/retry':
                        db.execute("UPDATE queue SET state='pending',next_try=0 WHERE id=? AND state IN ('retry','failed')",(item_id,))
                        session['notice']='Intake scheduled for retry.'
                    elif self.path=='/delivered':
                        db.execute("UPDATE queue SET claim=NULL,claim_expires=NULL,message='Claim slip handed over.' WHERE id=? AND claim IS NOT NULL",(item_id,))
                        session['notice']='The client’s claim code was cleared from this PC.'
                    elif self.path=='/claim':
                        if not row['claim'] or not valid_expiration(row['claim_expires']) or dt.datetime.fromisoformat(row['claim_expires'].replace('Z','+00:00')).timestamp()<=time.time():
                            raise DeskError(410,'This claim slip is no longer available. APG staff can issue a new code online.')
                        code=secret_bytes(row['claim'],False).decode()
                        body='<h1>Claim your APG Garage</h1><p>'+html_text(data['firstName']+' '+data['lastInitial']+'.')+'</p><p>Visit <strong>apg.echeneis.co/account</strong>, choose Use an activation code, and enter this code.</p><code class="code">'+html_text(code)+'</code><p class="note">Valid until '+html_text(local_time(row['claim_expires']))+'.</p>'
                        body+='<div class="actions"><span>Press Ctrl+P to print.</span>'+button('/delivered',csrf,'Mark handed over',{'id':item_id})+'<a href="/">Return to local desk</a></div>'
                        self.send(200,page('Client claim slip',body,slip=True))
                        return
            else:
                raise DeskError(404,'Page not found.')
            self.server.wake.set()
            self.send(303,redirect=True)
        except DeskError as error:
            self.error_page(error)
        except (sqlite3.Error,RuntimeError):
            self.error_page(DeskError(503,'The local desk could not save this change. Retry with the same form.'))


def default_directory():
    if os.name=='nt':
        return Path(os.environ['LOCALAPPDATA']) / 'Echeneis' / 'APGFrontDeskDev'
    return Path.home() / '.local' / 'share' / 'apg-front-desk-dev'


def local_service(store):
    def get(path):
        conn = http.client.HTTPConnection(HOST, PORT, timeout=1)
        try:
            conn.request('GET', path)
            response = conn.getresponse()
            return response.status, response.read(4096)
        finally:
            conn.close()

    try:
        status, body = get('/health')
        if status == 200:
            info = json.loads(body)
            if isinstance(info, dict) and info.get('service') == 'apg-front-desk-dev':
                if info.get('instance') != store.instance:
                    return 'other profile'
                return 'ready' if info.get('protocol') == SERVICE_PROTOCOL else 'earlier release'
        elif status == 404:
            status, body = get('/')
            if status == 200 and '<title>Unlock desk · APG local</title>'.encode() in body:
                return 'earlier release'
    except ConnectionRefusedError:
        return 'stopped'
    except (OSError, http.client.HTTPException, ValueError):
        pass
    return 'port occupied'


def ensure_service(store):
    state = local_service(store)
    if state == 'stopped':
        executable = Path(sys.executable)
        options = {'start_new_session': True} if os.name != 'nt' else {'creationflags': subprocess.CREATE_NO_WINDOW}
        if os.name == 'nt' and executable.with_name('pythonw.exe').is_file():
            executable = executable.with_name('pythonw.exe')
        with open(os.devnull, 'r+b') as quiet:
            subprocess.Popen([str(executable), '-I', str(Path(__file__).resolve()), 'serve', '--data-dir', str(store.directory.resolve())],
                             cwd=store.directory, stdin=quiet, stdout=quiet, stderr=quiet, **options)
        deadline = time.monotonic() + 8
        while state == 'stopped' and time.monotonic() < deadline:
            time.sleep(0.2)
            state = local_service(store)
    if state == 'earlier release':
        print('The previous APG service is running. The update will start the next time you sign in to Windows.')
    elif state == 'other profile':
        raise DeskError(409, 'The local desk is running under another Windows profile. Open the shortcut from the shop profile.')
    elif state != 'ready':
        raise DeskError(503, f'APG could not open its local service on {HOST}:{PORT} ({state}). Run APG Connection Status or repair the installation.')


def connection_report(store, cloud, check):
    state = local_service(store)
    print('Local desk:', state)
    with store.connection() as db:
        saved = store.read(db, 'machine_credential') is not None
        print('Saved pairing:', 'yes' if saved else 'no')
        print('Last completed sync:', local_time(store.read(db, 'sync_at')))
        print('Last directory refresh:', local_time(store.read(db, 'directory_at')))
        counts = dict(db.execute('SELECT state,count(*) FROM queue GROUP BY state'))
        print('Waiting to upload:', counts.get('pending', 0) + counts.get('retry', 0))
        print('Intakes needing correction:', counts.get('failed', 0))
    drawings = BlueprintCache(store.directory).snapshot()
    print('Offline blueprints:', len(drawings['sheets']), 'vehicles,', drawings['viewCount'], 'views')
    if drawings['updated']:
        print('Last blueprint refresh:', local_time(drawings['updated']))
    if not check:
        return 0
    if not saved:
        print('Cloud connection: local only. Open Pair APG Front Desk when a code is available.')
        return 1
    try:
        result = cloud.request('/api/machine/status', store.token())
        if result.get('paired') is not True:
            raise DeskError(502, 'APG did not confirm this connection.')
    except DeskError as error:
        print('Cloud connection:', str(error))
        return 1
    print('Cloud connection: APG accepted the pairing for this PC.')
    return 0 if state == 'ready' else 1


def main():
    parser=argparse.ArgumentParser(description='APG local front desk')
    parser.add_argument('action',choices=['pair','serve','open','status'])
    parser.add_argument('--data-dir',type=Path,default=default_directory())
    parser.add_argument('--wait',action='store_true',help='Keep the window open until Enter is pressed.')
    parser.add_argument('--if-needed',action='store_true',help='Keep the current pairing during installation or repair.')
    parser.add_argument('--check',action='store_true',help='Check the saved pairing with APG without uploading intakes.')
    args=parser.parse_args()
    if os.name!='nt':
        os.umask(0o077)
    try:
        store=Store(args.data_dir)
        if args.action=='pair':
            if args.if_needed and store.token():
                print('Existing pairing kept. APG Connection Status can verify it online.')
                return 0
            if not sys.stdin.isatty():
                raise DeskError(400,'Run the pairing command in an interactive Windows terminal, or use the offline setup option.')
            code=getpass.getpass('APG owner pairing code (press Enter to keep using local mode): ').strip().lower()
            if code:
                store.pair(Cloud(),code)
                print('APG confirmed pairing. The local front desk will sync automatically.')
            else:
                print('Machine pairing was left as configured. Local intake is available.')
        elif args.action=='open':
            ensure_service(store)
            code=store.issue_unlock()
            print('APG Front Desk ·',LOCAL, '\nOne-time desk unlock code:',code,'\nValid for 15 minutes under your Windows account.',flush=True)
            webbrowser.open(LOCAL + '/')
        elif args.action=='status':
            return connection_report(store, Cloud(), args.check)
        else:
            try:
                server=DeskServer(store,Cloud())
            except OSError:
                raise DeskError(503,'The local port is in use. Open the APG Front Desk shortcut if it is already running.') from None
            worker=threading.Thread(target=server.run_sync,daemon=True)
            worker.start()
            drawings=threading.Thread(target=server.run_blueprints,daemon=True)
            drawings.start()
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                server.stopping.set(); server.wake.set(); server.blueprint_wake.set(); server.server_close()
        return 0
    except (DeskError,RuntimeError,sqlite3.Error,OSError) as exc:
        print(str(exc) if isinstance(exc,DeskError) else 'APG could not access its local storage under this account.',file=sys.stderr)
        return 1
    finally:
        if args.wait and sys.stdin.isatty():
            input('Press Enter to close this window. ')


if __name__=='__main__':
    sys.exit(main())
