import test from 'node:test';
import assert from 'node:assert/strict';
import {portNumber,localPort} from './wireless.mjs';

test('accept only valid nonprivileged wireless ports',()=>{
  for(const value of ['',null,'-1',0,1024,'1234x',65536,'1e4'])assert.equal(portNumber(value),0);
  assert.equal(portNumber('42317\n'),42317);
});

test('accept a matching local connection record and ignore pairing, goodbye and malformed answers',()=>{
  const ip='192.168.1.2',peer={address:ip,port:5353};
  const packet=Buffer.from('\0\0\x84\0\0\x01\0\0\0\0\0\x01\x10_adb-tls-connect\x04_tcp\x05local\0\0\x0c\0\x01\x05adb-x\xc0\x0c\0\x21\x80\x01\0\0\0\x60\0\x07\0\0\0\0\xab\xcd\0','latin1');
  assert.equal(localPort(packet,peer,ip),0xabcd);
  assert.equal(localPort(packet,{...peer,address:'192.168.1.3'},ip),0);
  for(let i=0;i<packet.length;i++)assert.equal(localPort(packet.subarray(0,i),peer,ip),0);
  for(const [start,value] of [[13,'_adb-tls-pairing'],[packet.length-10,'\0'],[12,'\xc0\x0c']]){
    const bad=Buffer.from(packet);bad.write(value,start,'latin1');
    assert.equal(localPort(bad,peer,ip),0);
  }
});
