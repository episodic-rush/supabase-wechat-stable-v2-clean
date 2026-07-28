import { describe, it, expect, beforeAll, afterAll } from '@jest/globals'
import { createClient, TestClient, ANON_KEY, uniqueName } from './utils/client'

// Endpoints used by the SDK's storage client (StorageBucketApi).
describe('Storage buckets', () => {
  let client: TestClient

  beforeAll(async () => {
    client = await createClient()
  })
  afterAll(async () => {
    await client.close()
  })

  const auth = (req: any) => req.set('apikey', ANON_KEY).set('Authorization', `Bearer ${ANON_KEY}`)

  it('creates, reads, lists and deletes a bucket', async () => {
    const id = uniqueName('bucket').toLowerCase()

    const created = await auth(client.post('/storage/v1/bucket')).send({
      id,
      name: id,
      public: false,
    })
    expect([200, 201]).toContain(created.status)
    expect(created.body).toHaveProperty('name', id)

    const fetched = await auth(client.get(`/storage/v1/bucket/${id}`))
    expect(fetched.status).toBe(200)
    expect(fetched.body).toHaveProperty('id', id)
    expect(fetched.body).toHaveProperty('public', false)

    const listed = await auth(client.get('/storage/v1/bucket'))
    expect(listed.status).toBe(200)
    expect(Array.isArray(listed.body)).toBe(true)
    expect(listed.body.some((bucket: any) => bucket.id === id)).toBe(true)

    const updated = await auth(client.put(`/storage/v1/bucket/${id}`)).send({ public: true })
    expect(updated.status).toBe(200)

    const afterUpdate = await auth(client.get(`/storage/v1/bucket/${id}`))
    expect(afterUpdate.body).toHaveProperty('public', true)

    const removed = await auth(client.delete(`/storage/v1/bucket/${id}`))
    expect([200, 204]).toContain(removed.status)

    const gone = await auth(client.get(`/storage/v1/bucket/${id}`))
    expect(gone.status).toBe(404)
  })

  it('returns 404 for an unknown bucket', async () => {
    const res = await auth(client.get(`/storage/v1/bucket/missing-${Date.now()}`))
    expect(res.status).toBe(404)
  })

  it('lists objects in an existing bucket', async () => {
    const id = uniqueName('objects').toLowerCase()
    await auth(client.post('/storage/v1/bucket')).send({ id, name: id, public: true })

    const res = await auth(client.post(`/storage/v1/object/list/${id}`)).send({
      prefix: '',
      limit: 100,
      offset: 0,
    })

    expect(res.status).toBe(200)
    expect(Array.isArray(res.body)).toBe(true)
  })
})
