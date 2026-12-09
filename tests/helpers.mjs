// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { createSign, generateKeyPairSync } from "node:crypto";
import { Readable, Writable } from "node:stream";
export const ISSUER = "https://id.example.test/identity/realms/junctura";
export const CLIENT = "health-hospital-b-web";
export function makeSigner(kid = "k1") {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" };
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const sign = (claims = {}, { header = {}, key = privateKey } = {}) => {
    const body = { iss: ISSUER, azp: CLIENT, exp: Math.floor(Date.now() / 1000) + 300,
      sub: "doctor-subject", preferred_username: "bacsi.benhvienb", ...claims };
    const input = `${encode({ alg: "RS256", typ: "JWT", kid, ...header })}.${encode(body)}`;
    return `${input}.${createSign("RSA-SHA256").update(input).sign(key).toString("base64url")}`;
  };
  return { jwk, sign, privateKey };
}

// Exercise the HTTP handler with streams so these tests do not require a listening socket.
export function requestHandler(handler, url, init = {}) {
  const req = Object.assign(Readable.from(init.body === undefined ? [] : [Buffer.from(init.body)]), {
    url, method: init.method ?? "GET", headers: Object.fromEntries(new Headers(init.headers)),
  });
  return new Promise((resolve, reject) => {
    let status, headers;
    const chunks = [];
    const res = new Writable({ write(chunk, _encoding, callback) { chunks.push(chunk); callback(); } });
    res.writeHead = (code, values) => { status = code; headers = values; };
    res.once("finish", () => resolve(new Response(chunks.length ? Buffer.concat(chunks) : null, { status, headers })));
    res.once("error", reject);
    Promise.resolve(handler(req, res)).catch(reject);
  });
}
