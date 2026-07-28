'use strict'
const express = require('express')
const { createAuthRouter } = require('./auth')
const { createRestRouter } = require('./rest')
const { createStorageRouter } = require('./storage')

const ANON_KEY = process.env.SUPABASE_ANON_KEY || 'anon-key'

function createApp() {
  const app = express()
  app.disable('x-powered-by')

  app.use(express.json({ limit: '5mb' }))
  // Tolerate the content types the WeChat fetch shim may send
  app.use(express.text({ type: ['text/plain', 'text/*'], limit: '5mb' }))
  app.use(express.raw({ type: 'application/octet-stream', limit: '5mb' }))

  // Malformed JSON should be a 400, not a 500
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ message: 'Could not parse request body', code: 'PGRST102' })
    }
    return next(err)
  })

  app.use((req, res, next) => {
    res.set('access-control-allow-origin', '*')
    res.set('access-control-allow-headers', '*')
    res.set('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
    if (req.method === 'OPTIONS') return res.status(204).send()
    return next()
  })

  // Health/root endpoints
  app.get('/', (req, res) =>
    res.json({ status: 'ok', service: 'supabase-wechat-backend', version: '2' })
  )
  app.get('/health', (req, res) => res.json({ status: 'ok' }))

  app.use('/auth/v1', createAuthRouter())
  app.use('/rest/v1', createRestRouter())
  app.use('/storage/v1', createStorageRouter())

  // Edge functions: echo back the payload
  app.all('/functions/v1/:name', (req, res) => {
    if (req.params.name === 'echo') {
      return res.status(200).json({ body: req.body === undefined ? null : req.body })
    }
    return res.status(404).json({ error: 'Function not found' })
  })

  app.use((req, res) => res.status(404).json({ message: 'Not Found', code: '404' }))

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err && err.status && err.status >= 400 ? err.status : 500
    return res.status(status).json({ message: (err && err.message) || 'Internal Server Error' })
  })

  return app
}

module.exports = { createApp, ANON_KEY }
