'use strict'
const express = require('express')
const { store, nextId, table } = require('./store')

// PostgREST-style error body
function pgError(res, status, message, extra) {
  return res.status(status).json({
    message,
    details: (extra && extra.details) || null,
    hint: (extra && extra.hint) || null,
    code: (extra && extra.code) || String(status),
  })
}

const OPERATORS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in'])

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

function coerce(raw) {
  if (raw === 'null') return null
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (raw !== '' && !Number.isNaN(Number(raw))) return Number(raw)
  return raw
}

function looseEqual(a, b) {
  if (a === b) return true
  if (a === null || a === undefined || b === null || b === undefined) return false
  return String(a) === String(b)
}

function likeToRegExp(pattern, flags) {
  const escaped = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${escaped.replace(/%/g, '.*').replace(/_/g, '.')}$`, flags)
}

function matchesFilter(row, column, expression) {
  const raw = String(expression)
  const dot = raw.indexOf('.')
  if (dot === -1) return looseEqual(row[column], coerce(raw))
  const op = raw.slice(0, dot)
  const operand = raw.slice(dot + 1)
  if (!OPERATORS.has(op)) return looseEqual(row[column], coerce(raw))

  const value = row[column]
  // In SQL, comparing NULL with an operator yields NULL, so the row is filtered
  // out. Plain JS would coerce null to 0 and wrongly match (e.g. null < 5).
  const isNull = value === null || value === undefined
  switch (op) {
    case 'eq':
      return looseEqual(value, coerce(operand))
    case 'neq':
      return !isNull && !looseEqual(value, coerce(operand))
    case 'gt':
      return !isNull && value > coerce(operand)
    case 'gte':
      return !isNull && value >= coerce(operand)
    case 'lt':
      return !isNull && value < coerce(operand)
    case 'lte':
      return !isNull && value <= coerce(operand)
    case 'is': {
      const target = coerce(operand)
      if (target === null) return value === null || value === undefined
      return value === target
    }
    case 'like':
      return typeof value === 'string' && likeToRegExp(operand, '').test(value)
    case 'ilike':
      return typeof value === 'string' && likeToRegExp(operand, 'i').test(value)
    case 'in': {
      const inner = operand.replace(/^\(/, '').replace(/\)$/, '')
      const items = inner.length ? inner.split(',').map((s) => coerce(s.replace(/^"|"$/g, ''))) : []
      return items.some((item) => looseEqual(value, item))
    }
    default:
      return false
  }
}

function applyFilters(rows, query) {
  let out = rows
  for (const [key, rawValue] of Object.entries(query)) {
    if (RESERVED.has(key)) continue
    const values = Array.isArray(rawValue) ? rawValue : [rawValue]
    for (const expression of values) {
      out = out.filter((row) => matchesFilter(row, key, expression))
    }
  }
  return out
}

function applyOrder(rows, order) {
  if (!order) return rows
  const clauses = String(order)
    .split(',')
    .map((clause) => clause.trim())
    .filter(Boolean)
    .map((clause) => {
      const parts = clause.split('.')
      return {
        column: parts[0],
        ascending: !parts.includes('desc'),
        nullsFirst: parts.includes('nullsfirst'),
      }
    })
  const sorted = [...rows]
  sorted.sort((a, b) => {
    for (const { column, ascending, nullsFirst } of clauses) {
      const av = a[column]
      const bv = b[column]
      const aNull = av === null || av === undefined
      const bNull = bv === null || bv === undefined
      if (aNull || bNull) {
        if (aNull && bNull) continue
        return aNull ? (nullsFirst ? -1 : 1) : nullsFirst ? 1 : -1
      }
      if (av < bv) return ascending ? -1 : 1
      if (av > bv) return ascending ? 1 : -1
    }
    return 0
  })
  return sorted
}

function project(rows, select) {
  if (!select || select === '*') return rows
  const columns = String(select)
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c && c !== '*')
  if (!columns.length) return rows
  // supports plain columns and `alias:column` renaming
  return rows.map((row) => {
    const out = {}
    for (const column of columns) {
      const [left, right] = column.split(':')
      if (right) out[left] = row[right]
      else out[left] = row[left]
    }
    return out
  })
}

function prefers(req) {
  const header = req.get('prefer') || ''
  return {
    representation: /return=representation/.test(header),
    minimal: /return=minimal/.test(header),
    count: (header.match(/count=(exact|planned|estimated)/) || [])[1] || null,
    mergeDuplicates: /resolution=merge-duplicates/.test(header),
    ignoreDuplicates: /resolution=ignore-duplicates/.test(header),
  }
}

// `.single()`/`.maybeSingle()` set this Accept header
function wantsSingle(req) {
  return (req.get('accept') || '').includes('application/vnd.pgrst.object+json')
}

function respond(req, res, rows, status, pref, total) {
  if (pref.count !== null) {
    const count = typeof total === 'number' ? total : rows.length
    res.set('content-range', `0-${Math.max(rows.length - 1, 0)}/${count}`)
  }
  if (wantsSingle(req)) {
    if (rows.length === 1) return res.status(status).json(rows[0])
    // PostgREST returns 406 when a single row was required but not produced
    return res.status(406).json({
      message: 'JSON object requested, multiple (or no) rows returned',
      details: `Results contain ${rows.length} rows, application/vnd.pgrst.object+json requires 1 row`,
      hint: null,
      code: 'PGRST116',
    })
  }
  return res.status(status).json(rows)
}

function createRestRouter() {
  const router = express.Router()

  router.get('/', (req, res) =>
    res.json({ swagger: '2.0', info: { title: 'PostgREST API', version: '11' } })
  )

  // RPC endpoints backed by simple built-in functions
  router.post('/rpc/:fn', (req, res) => {
    const fn = req.params.fn
    const args = req.body || {}
    if (fn === 'echo') return res.status(200).json(args)
    if (fn === 'add') {
      const a = Number(args.a)
      const b = Number(args.b)
      if (Number.isNaN(a) || Number.isNaN(b)) {
        return pgError(res, 400, 'invalid input syntax for type numeric', { code: '22P02' })
      }
      return res.status(200).json(a + b)
    }
    if (fn === 'row_count') {
      const name = String(args.table_name || '')
      return res.status(200).json(store.tables.has(name) ? table(name).length : 0)
    }
    return pgError(res, 404, `Could not find the function public.${fn}`, { code: 'PGRST202' })
  })

  router.get('/:table', (req, res) => {
    const rows = table(req.params.table)
    const pref = prefers(req)
    let result = applyFilters(rows, req.query)
    const matched = result.length
    result = applyOrder(result, req.query.order)
    const offset = req.query.offset !== undefined ? parseInt(req.query.offset, 10) : 0
    const limit = req.query.limit !== undefined ? parseInt(req.query.limit, 10) : undefined
    if (offset) result = result.slice(offset)
    if (limit !== undefined && !Number.isNaN(limit)) result = result.slice(0, limit)
    return respond(req, res, project(result, req.query.select), 200, pref, matched)
  })

  router.post('/:table', (req, res) => {
    const name = req.params.table
    const rows = table(name)
    const pref = prefers(req)
    const payload = req.body

    if (payload === undefined || payload === null) {
      return pgError(res, 400, 'Could not parse request body', { code: 'PGRST102' })
    }
    const incoming = Array.isArray(payload) ? payload : [payload]
    for (const item of incoming) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        return pgError(res, 400, 'Could not parse request body as JSON object', {
          code: 'PGRST102',
        })
      }
    }

    const conflictColumns = req.query.on_conflict
      ? String(req.query.on_conflict)
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
      : []
    const affected = []

    for (const item of incoming) {
      let existing = null
      if (conflictColumns.length) {
        existing = rows.find((row) =>
          conflictColumns.every((col) => looseEqual(row[col], item[col]))
        )
      }
      if (existing && pref.ignoreDuplicates) {
        continue
      }
      if (existing && conflictColumns.length) {
        Object.assign(existing, item, { id: existing.id })
        affected.push(existing)
        continue
      }
      const row = { id: item.id !== undefined ? item.id : nextId(), ...item }
      if (row.created_at === undefined) row.created_at = new Date().toISOString()
      rows.push(row)
      affected.push(row)
    }

    if (!pref.representation) {
      if (pref.count !== null) res.set('content-range', `*/${affected.length}`)
      return res.status(201).send()
    }
    return respond(req, res, project(affected, req.query.select), 201, pref, affected.length)
  })

  router.patch('/:table', (req, res) => {
    const rows = table(req.params.table)
    const pref = prefers(req)
    const patch = req.body
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
      return pgError(res, 400, 'Could not parse request body as JSON object', { code: 'PGRST102' })
    }
    const targets = applyFilters(rows, req.query)
    for (const row of targets) {
      Object.assign(row, patch, { id: row.id })
    }
    if (!pref.representation) {
      if (pref.count !== null) res.set('content-range', `*/${targets.length}`)
      return res.status(204).send()
    }
    return respond(req, res, project(targets, req.query.select), 200, pref, targets.length)
  })

  router.delete('/:table', (req, res) => {
    const name = req.params.table
    const rows = table(name)
    const pref = prefers(req)
    const targets = applyFilters(rows, req.query)
    const remaining = rows.filter((row) => !targets.includes(row))
    store.tables.set(name, remaining)
    if (!pref.representation) {
      if (pref.count !== null) res.set('content-range', `*/${targets.length}`)
      return res.status(204).send()
    }
    return respond(req, res, project(targets, req.query.select), 200, pref, targets.length)
  })

  return router
}

module.exports = { createRestRouter }
