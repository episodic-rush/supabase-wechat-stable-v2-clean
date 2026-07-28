import { describe, it, expect, beforeAll, afterAll } from '@jest/globals'
import { createClient, TestClient, ANON_KEY, uniqueName } from './utils/client'

// Mirrors the PostgREST wire format produced by the SDK's query builders:
// `Prefer: return=representation` to get rows back, `?col=eq.value` filters,
// and `Accept: application/vnd.pgrst.object+json` for `.single()`.
describe('REST CRUD (PostgREST compatible)', () => {
  let client: TestClient
  const table = '/rest/v1/todos'

  beforeAll(async () => {
    client = await createClient()
  })
  afterAll(async () => {
    await client.close()
  })

  const auth = (req: any) => req.set('apikey', ANON_KEY).set('Authorization', `Bearer ${ANON_KEY}`)

  async function createTodo(task: string, done = false) {
    const res = await auth(client.post(table))
      .set('Prefer', 'return=representation')
      .send({ task, done })
    expect([200, 201]).toContain(res.status)
    expect(Array.isArray(res.body)).toBe(true)
    return res.body[0]
  }

  it('creates a row and returns it with return=representation', async () => {
    const task = uniqueName('task')
    const row = await createTodo(task)

    expect(row).toHaveProperty('id')
    expect(row.task).toBe(task)
    expect(row.done).toBe(false)
  })

  it('reads rows back filtered by a column', async () => {
    const task = uniqueName('read')
    const row = await createTodo(task)

    const res = await auth(client.get(`${table}?select=*&id=eq.${encodeURIComponent(row.id)}`))
    expect(res.status).toBe(200)
    expect(Array.isArray(res.body)).toBe(true)
    expect(res.body).toHaveLength(1)
    expect(res.body[0].task).toBe(task)
  })

  it('returns a bare object for a single-row request', async () => {
    const task = uniqueName('single')
    const row = await createTodo(task)

    const res = await auth(client.get(`${table}?select=*&id=eq.${encodeURIComponent(row.id)}`)).set(
      'Accept',
      'application/vnd.pgrst.object+json'
    )

    expect(res.status).toBe(200)
    expect(Array.isArray(res.body)).toBe(false)
    expect(res.body.task).toBe(task)
  })

  it('projects only the selected columns', async () => {
    const task = uniqueName('project')
    const row = await createTodo(task)

    const res = await auth(client.get(`${table}?select=task&id=eq.${encodeURIComponent(row.id)}`))
    expect(res.status).toBe(200)
    expect(res.body[0]).toHaveProperty('task', task)
    expect(res.body[0]).not.toHaveProperty('done')
  })

  it('updates a row with PATCH', async () => {
    const task = uniqueName('patch')
    const row = await createTodo(task)

    const res = await auth(client.patch(`${table}?id=eq.${encodeURIComponent(row.id)}`))
      .set('Prefer', 'return=representation')
      .send({ done: true })

    expect([200, 204]).toContain(res.status)
    if (res.status === 200) {
      expect(Array.isArray(res.body)).toBe(true)
      expect(res.body[0].done).toBe(true)
    }

    const after = await auth(client.get(`${table}?select=*&id=eq.${encodeURIComponent(row.id)}`))
    expect(after.status).toBe(200)
    expect(after.body[0].done).toBe(true)
  })

  it('deletes a row and it is no longer returned', async () => {
    const task = uniqueName('delete')
    const row = await createTodo(task)

    const res = await auth(client.delete(`${table}?id=eq.${encodeURIComponent(row.id)}`)).set(
      'Prefer',
      'return=representation'
    )
    expect([200, 204]).toContain(res.status)

    const after = await auth(client.get(`${table}?select=*&id=eq.${encodeURIComponent(row.id)}`))
    expect(after.status).toBe(200)
    expect(after.body).toHaveLength(0)
  })

  it('supports ordering and limiting results', async () => {
    const tag = uniqueName('ordered')
    await createTodo(`${tag}_a`)
    await createTodo(`${tag}_b`)
    await createTodo(`${tag}_c`)

    const res = await auth(
      client.get(
        `${table}?select=*&task=like.${encodeURIComponent(`${tag}%`)}&order=task.desc&limit=2`
      )
    )

    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(2)
    expect(res.body[0].task).toBe(`${tag}_c`)
    expect(res.body[1].task).toBe(`${tag}_b`)
  })

  it('reports an exact count in the content-range header', async () => {
    const tag = uniqueName('counted')
    await createTodo(`${tag}_1`)
    await createTodo(`${tag}_2`)

    const res = await auth(
      client.get(`${table}?select=*&task=like.${encodeURIComponent(`${tag}%`)}`)
    ).set('Prefer', 'count=exact')

    expect(res.status).toBe(200)
    const contentRange = res.headers['content-range']
    expect(contentRange).toBeDefined()
    expect(String(contentRange).split('/')[1]).toBe('2')
  })

  it('inserts many rows in one request', async () => {
    const tag = uniqueName('bulk')
    const res = await auth(client.post(table))
      .set('Prefer', 'return=representation')
      .send([{ task: `${tag}_1` }, { task: `${tag}_2` }])

    expect([200, 201]).toContain(res.status)
    expect(res.body).toHaveLength(2)
  })

  it('rejects a malformed insert body', async () => {
    const res = await auth(client.post(table))
      .set('Content-Type', 'application/json')
      .send('this is not json')

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
  })

  it('calls an RPC function', async () => {
    const res = await auth(client.post('/rest/v1/rpc/add')).send({ a: 2, b: 3 })
    expect(res.status).toBe(200)
    expect(res.body).toBe(5)
  })

  it('returns 404 for an unknown RPC function', async () => {
    const res = await auth(client.post(`/rest/v1/rpc/missing_${Date.now()}`)).send({})
    expect(res.status).toBe(404)
  })
})
