'use strict'
const crypto = require('crypto')

// In-memory data store. A deployed implementation would back this with Postgres.
function createStore() {
  return {
    users: new Map(), // id -> user
    usersByEmail: new Map(), // email(lower) -> id
    usersByPhone: new Map(), // phone -> id
    refreshTokens: new Map(), // token -> userId
    revokedTokens: new Set(),
    tables: new Map(), // tableName -> [rows]
    buckets: new Map(), // id -> bucket
    objects: new Map(), // `${bucket}/${path}` -> object
    seq: 0,
  }
}

const store = createStore()

function nextId() {
  store.seq += 1
  return store.seq
}

function uuid() {
  return crypto.randomUUID()
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false
  const [salt, hash] = stored.split(':')
  const candidate = crypto.scryptSync(String(password), salt, 32).toString('hex')
  const a = Buffer.from(candidate)
  const b = Buffer.from(hash)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

// Rows live in loosely-typed tables so any table name works, mirroring PostgREST
function table(name) {
  if (!store.tables.has(name)) store.tables.set(name, [])
  return store.tables.get(name)
}

module.exports = { store, nextId, uuid, hashPassword, verifyPassword, table }
