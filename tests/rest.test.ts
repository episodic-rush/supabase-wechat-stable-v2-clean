import { createClient, TestClient, ANON_KEY, uniqueName } from './utils/client'

describe('rest (PostgREST-compatible) queries', () => {
  let client: TestClient
  let tableName: string

  beforeAll(async () => {
    client = await createClient()
  })

  afterAll(async () => {
    await client.close()
  })

  // Each test group works in its own table so runs never collide.
  beforeEach(() => {
    tableName = uniqueName('tbl').replace(/[^a-z0-9_]/gi, '_')
  })

  const insert = (rows: unknown, query = '') =>
    client
      .post(`/rest/v1/${tableName}${query}`)
      .set('apikey', ANON_KEY)
      .set('Prefer', 'return=representation')
      .send(rows as any)

  const select = (query = '') => client.get(`/rest/v1/${tableName}${query}`).set('apikey', ANON_KEY)

  describe('insert', () => {
    it('inserts a single row and returns the representation', async () => {
      const res = await insert({ name: 'apple', qty: 3 })
      expect(res.status).toBe(201)
      expect(Array.isArray(res.body)).toBe(true)
      expect(res.body).toHaveLength(1)
      expect(res.body[0]).toMatchObject({ name: 'apple', qty: 3 })
      expect(res.body[0].id).toBeDefined()
      expect(res.body[0].created_at).toBeDefined()
    })

    it('inserts many rows at once', async () => {
      const res = await insert([
        { name: 'a', qty: 1 },
        { name: 'b', qty: 2 },
        { name: 'c', qty: 3 },
      ])
      expect(res.status).toBe(201)
      expect(res.body).toHaveLength(3)
      expect(res.body.map((r: any) => r.name)).toEqual(['a', 'b', 'c'])
    })

    it('returns 201 with no body when representation is not requested', async () => {
      const res = await client
        .post(`/rest/v1/${tableName}`)
        .set('apikey', ANON_KEY)
        .send({ name: 'quiet' })
      expect(res.status).toBe(201)
      expect(res.body).toEqual({})
    })

    it('rejects a non-object payload', async () => {
      const res = await client
        .post(`/rest/v1/${tableName}`)
        .set('apikey', ANON_KEY)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify(['not-an-object']))
      expect(res.status).toBe(400)
      expect(res.body.code).toBe('PGRST102')
    })

    it('rejects malformed JSON with a 400', async () => {
      const res = await client
        .post(`/rest/v1/${tableName}`)
        .set('apikey', ANON_KEY)
        .set('Content-Type', 'application/json')
        .send('{"broken":')
      expect(res.status).toBe(400)
    })
  })

  describe('select and filters', () => {
    beforeEach(async () => {
      await insert([
        { name: 'apple', qty: 5, color: 'red', active: true },
        { name: 'banana', qty: 3, color: 'yellow', active: false },
        { name: 'cherry', qty: 10, color: 'red', active: true },
        { name: 'date', qty: null, color: null, active: false },
      ])
    })

    it('selects all rows', async () => {
      const res = await select()
      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(4)
    })

    it('filters with eq', async () => {
      const res = await select('?name=eq.apple')
      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(1)
      expect(res.body[0].name).toBe('apple')
    })

    it('filters with neq', async () => {
      const res = await select('?name=neq.apple')
      expect(res.body).toHaveLength(3)
    })

    it('filters with gt / gte / lt / lte', async () => {
      expect((await select('?qty=gt.3')).body.map((r: any) => r.name)).toEqual(['apple', 'cherry'])
      expect((await select('?qty=gte.5')).body.map((r: any) => r.name)).toEqual(['apple', 'cherry'])
      expect((await select('?qty=lt.5')).body.map((r: any) => r.name)).toEqual(['banana'])
      expect((await select('?qty=lte.5')).body.map((r: any) => r.name)).toEqual(['apple', 'banana'])
    })

    it('filters with like and ilike', async () => {
      expect((await select('?name=like.app%25')).body).toHaveLength(1)
      expect((await select('?name=ilike.APP%25')).body).toHaveLength(1)
      expect((await select('?name=like.APP%25')).body).toHaveLength(0)
    })

    it('filters with is null', async () => {
      const res = await select('?qty=is.null')
      expect(res.body).toHaveLength(1)
      expect(res.body[0].name).toBe('date')
    })

    it('filters with in', async () => {
      const res = await select('?name=in.(apple,cherry)')
      expect(res.body.map((r: any) => r.name).sort()).toEqual(['apple', 'cherry'])
    })

    it('filters on booleans', async () => {
      expect((await select('?active=is.true')).body).toHaveLength(2)
    })

    it('combines multiple filters', async () => {
      const res = await select('?color=eq.red&qty=gt.5')
      expect(res.body).toHaveLength(1)
      expect(res.body[0].name).toBe('cherry')
    })

    it('projects a subset of columns', async () => {
      const res = await select('?select=name,qty&name=eq.apple')
      expect(res.body[0]).toEqual({ name: 'apple', qty: 5 })
    })

    it('supports aliased columns', async () => {
      const res = await select('?select=label:name&name=eq.apple')
      expect(res.body[0]).toEqual({ label: 'apple' })
    })

    it('orders ascending and descending', async () => {
      const asc = await select('?order=name.asc')
      expect(asc.body.map((r: any) => r.name)).toEqual(['apple', 'banana', 'cherry', 'date'])
      const desc = await select('?order=name.desc')
      expect(desc.body.map((r: any) => r.name)).toEqual(['date', 'cherry', 'banana', 'apple'])
    })

    it('applies limit and offset', async () => {
      const res = await select('?order=name.asc&limit=2')
      expect(res.body.map((r: any) => r.name)).toEqual(['apple', 'banana'])
      const offset = await select('?order=name.asc&offset=2&limit=2')
      expect(offset.body.map((r: any) => r.name)).toEqual(['cherry', 'date'])
    })

    it('returns an exact count via content-range', async () => {
      const res = await select('?limit=2').set('Prefer', 'count=exact')
      expect(res.status).toBe(200)
      expect(res.headers['content-range']).toBe('0-1/4')
    })

    it('returns a single object for single()', async () => {
      const res = await select('?name=eq.apple').set('Accept', 'application/vnd.pgrst.object+json')
      expect(res.status).toBe(200)
      expect(Array.isArray(res.body)).toBe(false)
      expect(res.body.name).toBe('apple')
    })

    it('returns 406 when single() matches multiple rows', async () => {
      const res = await select('?color=eq.red').set('Accept', 'application/vnd.pgrst.object+json')
      expect(res.status).toBe(406)
      expect(res.body.code).toBe('PGRST116')
    })

    it('returns 406 when single() matches no rows', async () => {
      const res = await select('?name=eq.nothing').set(
        'Accept',
        'application/vnd.pgrst.object+json'
      )
      expect(res.status).toBe(406)
    })

    it('returns an empty array for an unknown table', async () => {
      const res = await client.get(`/rest/v1/${uniqueName('empty')}`).set('apikey', ANON_KEY)
      expect(res.status).toBe(200)
      expect(res.body).toEqual([])
    })
  })

  describe('update', () => {
    beforeEach(async () => {
      await insert([
        { name: 'a', qty: 1 },
        { name: 'b', qty: 2 },
      ])
    })

    it('patches matching rows and returns them', async () => {
      const res = await client
        .patch(`/rest/v1/${tableName}?name=eq.a`)
        .set('apikey', ANON_KEY)
        .set('Prefer', 'return=representation')
        .send({ qty: 99 })

      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(1)
      expect(res.body[0].qty).toBe(99)

      const after = await select('?name=eq.a')
      expect(after.body[0].qty).toBe(99)
    })

    it('returns 204 without representation', async () => {
      const res = await client
        .patch(`/rest/v1/${tableName}?name=eq.b`)
        .set('apikey', ANON_KEY)
        .send({ qty: 7 })
      expect(res.status).toBe(204)
    })

    it('does not modify non-matching rows', async () => {
      await client
        .patch(`/rest/v1/${tableName}?name=eq.a`)
        .set('apikey', ANON_KEY)
        .send({ qty: 42 })
      const untouched = await select('?name=eq.b')
      expect(untouched.body[0].qty).toBe(2)
    })

    it('never changes the primary key', async () => {
      const original = (await select('?name=eq.a')).body[0]
      const res = await client
        .patch(`/rest/v1/${tableName}?name=eq.a`)
        .set('apikey', ANON_KEY)
        .set('Prefer', 'return=representation')
        .send({ id: 999999 })
      expect(res.status).toBe(200)
      expect(res.body[0].id).toBe(original.id)
    })

    it('rejects an array body', async () => {
      const res = await client
        .patch(`/rest/v1/${tableName}?name=eq.a`)
        .set('apikey', ANON_KEY)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify([{ qty: 1 }]))
      expect(res.status).toBe(400)
    })
  })

  describe('upsert', () => {
    it('merges duplicates on the conflict target', async () => {
      await insert([{ sku: 'X1', qty: 1 }])
      const res = await insert({ sku: 'X1', qty: 50 }, '?on_conflict=sku')

      expect(res.status).toBe(201)
      expect(res.body[0].qty).toBe(50)

      const all = await select()
      expect(all.body).toHaveLength(1)
    })

    it('ignores duplicates when asked to', async () => {
      await insert([{ sku: 'Y1', qty: 1 }])
      const res = await client
        .post(`/rest/v1/${tableName}?on_conflict=sku`)
        .set('apikey', ANON_KEY)
        .set('Prefer', 'return=representation,resolution=ignore-duplicates')
        .send({ sku: 'Y1', qty: 999 })

      expect(res.status).toBe(201)
      const all = await select()
      expect(all.body).toHaveLength(1)
      expect(all.body[0].qty).toBe(1)
    })

    it('inserts when there is no conflict', async () => {
      await insert([{ sku: 'Z1', qty: 1 }])
      await insert({ sku: 'Z2', qty: 2 }, '?on_conflict=sku')
      const all = await select()
      expect(all.body).toHaveLength(2)
    })
  })

  describe('delete', () => {
    beforeEach(async () => {
      await insert([
        { name: 'a', qty: 1 },
        { name: 'b', qty: 2 },
        { name: 'c', qty: 3 },
      ])
    })

    it('deletes matching rows and returns them', async () => {
      const res = await client
        .delete(`/rest/v1/${tableName}?name=eq.a`)
        .set('apikey', ANON_KEY)
        .set('Prefer', 'return=representation')

      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(1)
      expect(res.body[0].name).toBe('a')

      const remaining = await select()
      expect(remaining.body.map((r: any) => r.name)).toEqual(['b', 'c'])
    })

    it('returns 204 without representation', async () => {
      const res = await client.delete(`/rest/v1/${tableName}?name=eq.b`).set('apikey', ANON_KEY)
      expect(res.status).toBe(204)
      expect((await select()).body).toHaveLength(2)
    })

    it('deletes nothing when no row matches', async () => {
      const res = await client
        .delete(`/rest/v1/${tableName}?name=eq.zzz`)
        .set('apikey', ANON_KEY)
        .set('Prefer', 'return=representation')
      expect(res.status).toBe(200)
      expect(res.body).toEqual([])
      expect((await select()).body).toHaveLength(3)
    })

    it('supports deleting several rows with in', async () => {
      await client.delete(`/rest/v1/${tableName}?name=in.(a,b)`).set('apikey', ANON_KEY)
      expect((await select()).body.map((r: any) => r.name)).toEqual(['c'])
    })
  })

  describe('rpc', () => {
    it('echoes arguments', async () => {
      const res = await client
        .post('/rest/v1/rpc/echo')
        .set('apikey', ANON_KEY)
        .send({ a: 1, b: 'two' })
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ a: 1, b: 'two' })
    })

    it('adds two numbers', async () => {
      const res = await client
        .post('/rest/v1/rpc/add')
        .set('apikey', ANON_KEY)
        .send({ a: 2, b: 40 })
      expect(res.status).toBe(200)
      expect(res.body).toBe(42)
    })

    it('rejects non-numeric arguments', async () => {
      const res = await client
        .post('/rest/v1/rpc/add')
        .set('apikey', ANON_KEY)
        .send({ a: 'x', b: 1 })
      expect(res.status).toBe(400)
      expect(res.body.code).toBe('22P02')
    })

    it('counts rows in a table', async () => {
      await insert([{ n: 1 }, { n: 2 }])
      const res = await client
        .post('/rest/v1/rpc/row_count')
        .set('apikey', ANON_KEY)
        .send({ table_name: tableName })
      expect(res.status).toBe(200)
      expect(res.body).toBe(2)
    })

    it('404s for an unknown function', async () => {
      const res = await client.post('/rest/v1/rpc/nope').set('apikey', ANON_KEY).send({})
      expect(res.status).toBe(404)
      expect(res.body.code).toBe('PGRST202')
    })
  })
})
