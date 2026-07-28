'use strict'
const express = require('express')
const { store } = require('./store')

function storageError(res, status, message, error) {
  return res.status(status).json({ statusCode: String(status), error: error || message, message })
}

function createStorageRouter() {
  const router = express.Router()

  router.get('/bucket', (req, res) => res.json([...store.buckets.values()]))

  router.post('/bucket', (req, res) => {
    const body = req.body || {}
    const id = body.id || body.name
    if (!id || typeof id !== 'string') {
      return storageError(res, 400, 'Bucket name is required', 'InvalidRequest')
    }
    if (store.buckets.has(id)) {
      return storageError(res, 409, 'The resource already exists', 'Duplicate')
    }
    const now = new Date().toISOString()
    store.buckets.set(id, {
      id,
      name: id,
      owner: '',
      public: Boolean(body.public),
      file_size_limit: body.file_size_limit || null,
      allowed_mime_types: body.allowed_mime_types || null,
      created_at: now,
      updated_at: now,
    })
    return res.status(200).json({ name: id })
  })

  router.get('/bucket/:id', (req, res) => {
    const bucket = store.buckets.get(req.params.id)
    if (!bucket) return storageError(res, 404, 'Bucket not found', 'not_found')
    return res.json(bucket)
  })

  router.put('/bucket/:id', (req, res) => {
    const bucket = store.buckets.get(req.params.id)
    if (!bucket) return storageError(res, 404, 'Bucket not found', 'not_found')
    bucket.public = Boolean((req.body || {}).public)
    bucket.updated_at = new Date().toISOString()
    return res.json({ message: 'Successfully updated' })
  })

  router.post('/bucket/:id/empty', (req, res) => {
    const bucket = store.buckets.get(req.params.id)
    if (!bucket) return storageError(res, 404, 'Bucket not found', 'not_found')
    for (const key of [...store.objects.keys()]) {
      if (key.startsWith(`${req.params.id}/`)) store.objects.delete(key)
    }
    return res.json({ message: 'Successfully emptied' })
  })

  router.delete('/bucket/:id', (req, res) => {
    const bucket = store.buckets.get(req.params.id)
    if (!bucket) return storageError(res, 404, 'Bucket not found', 'not_found')
    for (const key of [...store.objects.keys()]) {
      if (key.startsWith(`${req.params.id}/`)) store.objects.delete(key)
    }
    store.buckets.delete(req.params.id)
    return res.json({ message: 'Successfully deleted' })
  })

  // list objects in a bucket
  router.post('/object/list/:bucket', (req, res) => {
    if (!store.buckets.has(req.params.bucket)) {
      return storageError(res, 404, 'Bucket not found', 'not_found')
    }
    const prefix = (req.body && req.body.prefix) || ''
    const objects = [...store.objects.entries()]
      .filter(([key]) => key.startsWith(`${req.params.bucket}/`))
      .map(([, value]) => value)
      .filter((object) => object.name.startsWith(prefix))
    return res.json(objects)
  })

  return router
}

module.exports = { createStorageRouter }
