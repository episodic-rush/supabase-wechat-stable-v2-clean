'use strict'
const crypto = require('crypto')

const SECRET = process.env.JWT_SECRET || 'super-secret-jwt-token-with-at-least-32-characters'

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function b64urlDecode(input) {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4))
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8')
}

function sign(payload, expiresInSeconds) {
  const iat = Math.floor(Date.now() / 1000)
  const body = { ...payload, iat, exp: iat + expiresInSeconds }
  const header = { alg: 'HS256', typ: 'JWT' }
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(body))}`
  const sig = crypto.createHmac('sha256', SECRET).update(unsigned).digest('base64')
  const sigUrl = sig.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${unsigned}.${sigUrl}`
}

function verify(token) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const unsigned = `${parts[0]}.${parts[1]}`
  const expected = crypto
    .createHmac('sha256', SECRET)
    .update(unsigned)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  // constant-time compare on equal-length buffers only
  const a = Buffer.from(parts[2])
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  let payload
  try {
    payload = JSON.parse(b64urlDecode(parts[1]))
  } catch (e) {
    return null
  }
  if (payload.exp && payload.exp <= Math.floor(Date.now() / 1000)) return null
  return payload
}

module.exports = { sign, verify }
