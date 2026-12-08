import contextlib
import datetime as dt
import hashlib
import http.client
import json
from pathlib import Path
import re
import tempfile
import threading
import time
import unittest
import urllib.parse
import uuid
from unittest import mock

import apg_local as desk


def intake(email='fixture@example.test'):
    return dict(requestId=str(uuid.uuid4()),firstName='Test',lastInitial='F',phone='(626) 555-0100',email=email,vehicle='Fixture car')


def cache_record(id, name='Fixture'):
    return dict(id=id,displayName=name,firstName=name,lastInitial='F',email='fixture@example.test',phone='555-010-0111',state='active',vehicles=['R129'],passwordHash='must-never-copy')


class FakeCloud:
    def __init__(self):
        self.receipts, self.codes = {}, {}
        self.pages={0:{'accounts':[cache_record('one')],'nextOffset':None}}
        self.lose_ack = False
        self.reject = False
        self.posted = []

    def request(self, path, token=None, data=None):
        if path=='/api/machine/pair':
            return {'token':'f'*64}
        if token != 'f'*64:
            raise AssertionError('unexpected credential')
        if path.startswith('/api/machine/accounts?offset='):
            result=self.pages[int(path.rsplit('=',1)[1])]
            if isinstance(result, Exception):
                raise result
            return result
        if path=='/api/machine/checkin':
            return {'ok':True}
        if path=='/api/machine/intakes':
            self.posted.append(data.copy())
            if self.reject:
                raise desk.DeskError(400,'One of the intake fields could not be accepted.')
            req=data['requestId']
            if req in self.receipts:
                return {'account':self.receipts[req], 'alreadyExists':True}
            self.receipts[req]={'email':data['email'],'id':'apg_'+str(uuid.uuid4()),'state':'pending'}
            code='1a'*16
            result={'account':self.receipts[req],'claimCode':code,'claimExpires':(dt.datetime.now(dt.timezone.utc)+dt.timedelta(days=7)).isoformat()}
            if self.lose_ack:
                self.lose_ack=False
                raise desk.DeskError(503,'Connection interrupted after commit.')
            return result
        raise AssertionError('unknown request')


class CompanionTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.store=desk.Store(self.temp.name);self.cloud=FakeCloud()

    def pair(self):
        self.store.pair(self.cloud,'ab'*24)

    def getrow(self,id):
        with self.store.connection() as db:
            return dict(db.execute('SELECT * FROM queue WHERE id=?',(id,)).fetchone())

    def test_offline_intake_survives_restart_and_retries_with_same_id_after_lost_receipt(self):
        v=intake();self.store.enqueue(v);self.store.enqueue(v)
        with self.assertRaises(desk.DeskError):self.store.sync(self.cloud)
        self.assertEqual(self.getrow(v['requestId'])['state'],'pending')
        self.store=desk.Store(self.temp.name);self.pair();self.cloud.lose_ack=True
        with self.assertRaises(desk.DeskError):self.store.sync(self.cloud)
        self.assertEqual(self.getrow(v['requestId'])['state'],'retry')
        with self.store.connection() as db:db.execute('UPDATE queue SET next_try=0')
        self.store.sync(self.cloud);row=self.getrow(v['requestId'])
        self.assertEqual(row['state'],'synced');self.assertEqual(len(self.cloud.receipts),1)
        self.assertEqual(self.cloud.posted[0],self.cloud.posted[1]);self.assertIsNone(row['claim']);self.assertIn('replacement',row['message'])

    def test_snapshot_restores_old_directory_if_a_later_page_fails_and_only_copies_whitelisted_data(self):
        self.pair();self.store.sync(self.cloud)
        self.cloud.pages={0:{'accounts':[cache_record('new')],'nextOffset':1},1:desk.DeskError(503,'Simulated dropped page.')}
        with self.assertRaises(desk.DeskError):self.store.sync(self.cloud)
        with self.store.connection() as db:
            self.assertEqual([r['id'] for r in db.execute('SELECT id FROM directory')],['one'])
        self.cloud.pages[1]={'accounts':[cache_record('another')],'nextOffset':None}
        self.store.sync(self.cloud)
        with self.store.connection() as db:
            self.assertEqual({r['id'] for r in db.execute('SELECT id FROM directory')},{'new','another'})
            self.assertNotIn('must-never-copy',str([tuple(r) for r in db.execute('SELECT * FROM directory')]))
        self.assertEqual(len(self.store.directory_page('r129',0)),2)

    def test_rejected_intake_can_be_corrected_and_duplicate_form_cannot_overwrite(self):
        self.pair();v=intake();self.store.enqueue(v);self.cloud.reject=True;self.store.sync(self.cloud)
        self.assertEqual(self.getrow(v['requestId'])['state'],'failed')
        with self.assertRaises(desk.DeskError):self.store.enqueue({**v,'email':'other@example.test'})
        updated=intake('other@example.test');updated['supersedes']=v['requestId'];self.store.enqueue(updated);self.store.enqueue(updated)
        self.assertEqual(self.getrow(v['requestId'])['state'],'corrected')
        self.cloud.reject=False;self.store.sync(self.cloud)
        self.assertEqual(self.getrow(updated['requestId'])['state'],'synced')
        self.assertTrue(self.getrow(updated['requestId'])['claim'])

    def test_loopback_dashboard_rejects_foreign_origin_host_and_forged_form_and_hands_over_only_one_slip(self):
        self.pair();v=intake();self.store.enqueue(v);self.store.sync(self.cloud)
        port_patch=mock.patch.object(desk,'PORT',0);port_patch.start();self.addCleanup(port_patch.stop)
        server=desk.DeskServer(self.store,self.cloud); real_port=server.server_address[1];port_patch.stop()
        patch_port=mock.patch.object(desk,'PORT',real_port);patch_port.start();self.addCleanup(patch_port.stop)
        origin=f'http://127.0.0.1:{real_port}';patch_url=mock.patch.object(desk,'LOCAL',origin);patch_url.start();self.addCleanup(patch_url.stop)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        def req(method,path='/',body=None,headers=None):
            c=http.client.HTTPConnection('127.0.0.1',real_port,timeout=3)
            try:
                c.request(method,path,urllib.parse.urlencode(body) if body is not None else None,headers or {})
                r=c.getresponse();return r.status,dict(r.getheaders()),r.read().decode()
            finally:c.close()
        status,_,_=req('GET',headers={'Host':'evil.invalid'});self.assertEqual(status,403)
        status,h,page=req('GET');self.assertEqual(status,200);self.assertNotIn(v['email'],page);self.assertIn('HttpOnly',h['Set-Cookie']);self.assertIn('SameSite=Strict',h['Set-Cookie']);self.assertEqual(h['Cache-Control'],'no-store')
        guest=h['Set-Cookie'].split(';')[0];csrf=re.search('name="csrf" value="([^"]+)"',page)[1];unlock=self.store.issue_unlock()
        headers={'Cookie':guest,'Origin':'http://evil.invalid','Content-Type':'application/x-www-form-urlencoded'}
        self.assertEqual(req('POST','/unlock',{'csrf':csrf,'code':unlock},headers)[0],403)
        headers['Origin']=origin
        self.assertEqual(req('POST','/unlock',{'csrf':'wrong','code':unlock},headers)[0],403)
        status,h,_=req('POST','/unlock',{'csrf':csrf,'code':unlock},headers);self.assertEqual(status,303);self.assertFalse(self.store.unlock(unlock))
        headers['Cookie']=h['Set-Cookie'].split(';')[0];status,_,page=req('GET',headers={'Cookie':headers['Cookie']});self.assertEqual(status,200);self.assertIn(v['email'],page);self.assertNotIn('f'*64,page);self.assertNotIn('1a'*16,page)
        csrf=re.search('name="csrf" value="([^"]+)"',page)[1];args={'csrf':csrf, 'id':v['requestId']}
        status,_,slip=req('POST','/claim',args,headers);self.assertEqual(status,200);self.assertIn('1a'*16,slip);self.assertNotIn('Intake queue',slip);self.assertNotIn(v['email'],slip)
        self.assertEqual(req('POST','/delivered',args,headers)[0],303);self.assertEqual(req('POST','/claim',args,headers)[0],410);self.assertIsNone(self.getrow(v['requestId'])['claim']);self.assertEqual(req('POST','/lock',{'csrf':csrf},headers)[0],303)
        self.assertNotIn(v['email'],req('GET',headers={'Cookie':headers['Cookie']})[2]);self.assertNotIn('f'*64,slip)

    def test_installer_hash_matches_exact_companion_and_claim_codes_exhaust(self):
        program=Path(desk.__file__);script=program.with_name('install.ps1').read_text()
        self.assertIn(hashlib.sha256(program.read_bytes()).hexdigest().upper(),script)
        self.assertIn('SetAccessRuleProtection($true,$false)',script)
        self.assertIn('APG Front Desk Service (Development).lnk',script)
        code=self.store.issue_unlock()
        for _ in range(8): self.assertFalse(self.store.unlock('wrong'))
        self.assertFalse(self.store.unlock(code))


if __name__=='__main__':unittest.main()
