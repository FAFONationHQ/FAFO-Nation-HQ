import {createPublicKey,createHash} from "node:crypto";
import {decodeCredentialPublicKey} from "@simplewebauthn/server/helpers";

export function semanticCredentialIdentity(raw) {
  if (!(raw instanceof Uint8Array) ||
      raw.length < 1 || raw.length > 8192)
    throw new Error("INVALID_KEY");

  const m = decodeCredentialPublicKey(raw);
  const kty = m.get(1);
  const alg = m.get(3);

  function bytes(label,length) {
    const v = m.get(label);
    if (!(v instanceof Uint8Array) ||
        !v.length ||
        (length && v.length !== length))
      throw new Error("INVALID_KEY_COMPONENT");
    return Buffer.from(v);
  }

  function unsigned(label) {
    const value = bytes(label);
    let i = 0;
    while (i < value.length - 1 && value[i] === 0) i++;
    const result = value.subarray(i);
    if (result.every(v => v === 0))
      throw new Error("INVALID_UNSIGNED_INTEGER");
    return result.toString("base64url");
  }

  let jwk;

  if (kty === 2 && alg === -7 && m.get(-1) === 1) {
    jwk = {
      kty:"EC",crv:"P-256",
      x:bytes(-2,32).toString("base64url"),
      y:bytes(-3,32).toString("base64url")
    };
  } else if (kty === 1 && alg === -8 && m.get(-1) === 6) {
    jwk = {
      kty:"OKP",crv:"Ed25519",
      x:bytes(-2,32).toString("base64url")
    };
  } else if (kty === 3 && [-257,-37].includes(alg)) {
    jwk = {
      kty:"RSA",
      n:unsigned(-1),
      e:unsigned(-2)
    };
  } else {
    throw new Error("UNQUALIFIED_KEY_TYPE");
  }

  const key = createPublicKey({key:jwk,format:"jwk"});

  return createHash("sha256")
    .update(key.export({format:"der",type:"spki"}))
    .digest("hex");
}

export function assertDistinctCredentialKeys(historical,replacement) {
  if (semanticCredentialIdentity(historical) ===
      semanticCredentialIdentity(replacement))
    throw new Error("HISTORICAL_KEY_REUSE");
}