import assert from "node:assert/strict";
import {generateKeyPairSync} from "node:crypto";

import {test} from "vitest";
import {
  semanticCredentialIdentity,
  assertDistinctCredentialKeys
} from "../../lib/foundation/owner-recovery-semantic-identity.mjs";

function integer(n) {
  const major = n < 0 ? 0x20 : 0;
  const v = n < 0 ? -1-n : n;
  if (v < 24) return Buffer.from([major+v]);
  if (v < 256) return Buffer.from([major+24,v]);
  if (v < 65536)
    return Buffer.from([major+25,v>>8,v&255]);
  throw new Error("TEST_INTEGER_RANGE");
}

function bstr(v) {
  const b = Buffer.from(v);
  let prefix;
  if (b.length < 24)
    prefix = Buffer.from([0x40+b.length]);
  else if (b.length < 256)
    prefix = Buffer.from([0x58,b.length]);
  else
    prefix = Buffer.from([0x59,b.length>>8,b.length&255]);
  return Buffer.concat([prefix,b]);
}

function map(fields,reverse=false) {
  const entries = [...fields];
  if (reverse) entries.reverse();
  return Buffer.concat([
    Buffer.from([0xa0+entries.length]),
    ...entries.flatMap(([k,v])=>[
      integer(k),
      typeof v === "number" ? integer(v) : bstr(v)
    ])
  ]);
}

function ec() {
  return generateKeyPairSync("ec",{
    namedCurve:"prime256v1"
  }).publicKey.export({format:"jwk"});
}

function ed() {
  return generateKeyPairSync("ed25519")
    .publicKey.export({format:"jwk"});
}

function rsa() {
  return generateKeyPairSync("rsa",{
    modulusLength:2048
  }).publicKey.export({format:"jwk"});
}

const bytes = v => Buffer.from(v,"base64url");

function ecFields(j) {
  return [
    [1,2],[3,-7],[-1,1],
    [-2,bytes(j.x)],[-3,bytes(j.y)]
  ];
}

function edFields(j) {
  return [
    [1,1],[3,-8],[-1,6],[-2,bytes(j.x)]
  ];
}

function rsaFields(j,alg=-257,padded=false) {
  const n = bytes(j.n);
  const e = bytes(j.e);
  return [
    [1,3],[3,alg],
    [-1,padded ? Buffer.concat([Buffer.from([0]),n]) : n],
    [-2,padded ? Buffer.concat([Buffer.from([0]),e]) : e]
  ];
}

const ecA = ecFields(ec());
const ecB = ecFields(ec());
const edA = edFields(ed());
const edB = edFields(ed());
const rsaA = rsa();
const rsaB = rsa();

for (const [name,a,b] of [
  ["ES256",ecA,ecB],
  ["Ed25519",edA,edB],
  ["RSA",rsaFields(rsaA),rsaFields(rsaB)]
]) {
  const original = map(a);
  const reordered = map(a,true);
  const distinct = map(b);

  test(name+" raw encoding differs",()=>{
    assert.notDeepEqual(original,reordered);
  });

  test(name+" semantic identity survives reordering",()=>{
    assert.equal(
      semanticCredentialIdentity(original),
      semanticCredentialIdentity(reordered)
    );
  });

  test(name+" historical key reuse denied",()=>{
    assert.throws(
      ()=>assertDistinctCredentialKeys(original,reordered),
      /HISTORICAL_KEY_REUSE/
    );
  });

  test(name+" distinct key accepted",()=>{
    assert.doesNotThrow(
      ()=>assertDistinctCredentialKeys(original,distinct)
    );
  });
}

test("RSA algorithm substitution does not create new identity",()=>{
  assert.equal(
    semanticCredentialIdentity(map(rsaFields(rsaA,-257))),
    semanticCredentialIdentity(map(rsaFields(rsaA,-37)))
  );
});

test("RSA leading zero padding does not create new identity",()=>{
  assert.equal(
    semanticCredentialIdentity(map(rsaFields(rsaA))),
    semanticCredentialIdentity(map(rsaFields(rsaA,-257,true)))
  );
});

test("Different key families remain distinct",()=>{
  const identities = [
    map(ecA),map(edA),map(rsaFields(rsaA))
  ].map(semanticCredentialIdentity);
  assert.equal(new Set(identities).size,3);
});

test("Empty key denied",()=>{
  assert.throws(()=>semanticCredentialIdentity(new Uint8Array()));
});

test("Oversized key denied",()=>{
  assert.throws(()=>semanticCredentialIdentity(new Uint8Array(8193)));
});

test("Missing key components denied",()=>{
  assert.throws(()=>semanticCredentialIdentity(map([[1,2],[3,-7],[-1,1]])));
});

test("Incorrect EC curve denied",()=>{
  const fields = ecA.map(([k,v])=>[k,k===-1 ? 2 : v]);
  assert.throws(()=>semanticCredentialIdentity(map(fields)));
});

test("Incorrect Ed25519 algorithm denied",()=>{
  const fields = edA.map(([k,v])=>[k,k===3 ? -7 : v]);
  assert.throws(()=>semanticCredentialIdentity(map(fields)));
});

test("Unsupported RSA algorithm denied",()=>{
  assert.throws(()=>semanticCredentialIdentity(map(rsaFields(rsaA,-65535))));
});

test("Zero RSA modulus denied",()=>{
  assert.throws(()=>semanticCredentialIdentity(map([
    [1,3],[3,-257],[-1,Buffer.from([0])],[-2,Buffer.from([3])]
  ])));
});
