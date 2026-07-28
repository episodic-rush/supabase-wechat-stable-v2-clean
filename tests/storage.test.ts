import { createClient, TestClient, ANON_KEY, uniqueName } from './utils/client'

describe('storage buckets', () => {
  let client: TestClient
  const created: string[] = []

  beforeAll(async () => {
    client = await createClient()
  })

  afterAll(async () => {
    // clean up so repeated runs against a shared deployment stay green
    for (const id of created) {
      await client.delete(`/storage/v1/bucket/${id}`).set('apikey', ANON_KEY)
    }
    await client.close()
  })

  const newBucket = async (options: Record<string, unknown> = {}) => {
    const id = uniqueName('bucket')
    const res = await client
      .post('/storage/v1/bucket')
      .set('apikey', ANON_KEY)
      .send({ id, name: id, ...options })
    if (res.status === 200) created.push(id)
    return { id, res }
  }

  it('creates a bucket', async () => {
    const { id, res } = await newBucket()
    expect(res.status).toBe(200)
    expect(res.body.name).toBe(id)
  })

  it('requires a bucket name', async () => {
    const res = await client.post('/storage/v1/bucket').set('apikey', ANON_KEY).send({})
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('InvalidRequest')
  })

  it('rejects a duplicate bucket', async () => {
    const { id } = await newBucket()
    const res = await client
      .post('/storage/v1/bucket')
      .set('apikey', ANON_KEY)
      .send({ id, name: id })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('Duplicate')
  })

  it('fetches a bucket by id', async () => {
    const { id } = await newBucket({ public: true })
    const res = await client.get(`/storage/v1/bucket/${id}`).set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ id, name: id, public: true })
    expect(res.body.created_at).toBeDefined()
  })

  it('404s for a missing bucket', async () => {
    const res = await client
      .get(`/storage/v1/bucket/${uniqueName('ghost')}`)
      .set('apikey', ANON_KEY)
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('not_found')
  })

  it('lists buckets including new ones', async () => {
    const { id } = await newBucket()
    const res = await client.get('/storage/v1/bucket').set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(Array.isArray(res.body)).toBe(true)
    expect(res.body.map((b: any) => b.id)).toContain(id)
  })

  it('updates a bucket to public', async () => {
    const { id } = await newBucket({ public: false })
    const res = await client
      .put(`/storage/v1/bucket/${id}`)
      .set('apikey', ANON_KEY)
      .send({ public: true })
    expect(res.status).toBe(200)
    expect(res.body.message).toMatch(/updated/i)

    const after = await client.get(`/storage/v1/bucket/${id}`).set('apikey', ANON_KEY)
    expect(after.body.public).toBe(true)
  })

  it('404s when updating a missing bucket', async () => {
    const res = await client
      .put(`/storage/v1/bucket/${uniqueName('ghost')}`)
      .set('apikey', ANON_KEY)
      .send({ public: true })
    expect(res.status).toBe(404)
  })

  it('empties a bucket', async () => {
    const { id } = await newBucket()
    const res = await client.post(`/storage/v1/bucket/${id}/empty`).set('apikey', ANON_KEY).send({})
    expect(res.status).toBe(200)
    expect(res.body.message).toMatch(/emptied/i)
  })

  it('deletes a bucket', async () => {
    const { id } = await newBucket()
    const res = await client.delete(`/storage/v1/bucket/${id}`).set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(res.body.message).toMatch(/deleted/i)

    const after = await client.get(`/storage/v1/bucket/${id}`).set('apikey', ANON_KEY)
    expect(after.status).toBe(404)
  })

  it('404s when deleting a missing bucket', async () => {
    const res = await client
      .delete(`/storage/v1/bucket/${uniqueName('ghost')}`)
      .set('apikey', ANON_KEY)
    expect(res.status).toBe(404)
  })

  it('lists objects in an empty bucket', async () => {
    const { id } = await newBucket()
    const res = await client
      .post(`/storage/v1/object/list/${id}`)
      .set('apikey', ANON_KEY)
      .send({ prefix: '' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })

  it('404s when listing objects of a missing bucket', async () => {
    const res = await client
      .post(`/storage/v1/object/list/${uniqueName('ghost')}`)
      .set('apikey', ANON_KEY)
      .send({ prefix: '' })
    expect(res.status).toBe(404)
  })
})
