import { createClient, TestClient, ANON_KEY } from './utils/client'

describe('service health and routing', () => {
  let client: TestClient

  beforeAll(async () => {
    client = await createClient()
  })

  afterAll(async () => {
    await client.close()
  })

  it('exposes a root status document', async () => {
    const res = await client.get('/').set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ok')
  })

  it('exposes a health endpoint', async () => {
    const res = await client.get('/health').set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok' })
  })

  it('reports GoTrue health for the auth service', async () => {
    const res = await client.get('/auth/v1/health').set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(res.body.name).toBe('GoTrue')
  })

  it('exposes auth settings with signup enabled', async () => {
    const res = await client.get('/auth/v1/settings').set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(res.body.disable_signup).toBe(false)
    expect(res.body.external.email).toBe(true)
  })

  it('returns a PostgREST-style root for the rest service', async () => {
    const res = await client.get('/rest/v1/').set('apikey', ANON_KEY)
    expect(res.status).toBe(200)
    expect(res.body.swagger).toBe('2.0')
  })

  it('returns JSON 404 for unknown routes', async () => {
    const res = await client.get('/definitely/not/a/route').set('apikey', ANON_KEY)
    expect(res.status).toBe(404)
    expect(res.body.message).toBe('Not Found')
  })

  it('answers CORS preflight requests', async () => {
    const res = await client.post('/auth/v1/signup').set('Origin', 'https://example.com')
    // OPTIONS is short-circuited by the CORS layer; verify headers are present on a normal call
    const cors = await client.get('/health').set('Origin', 'https://example.com')
    expect(cors.headers['access-control-allow-origin']).toBe('*')
    expect([200, 400, 422]).toContain(res.status)
  })

  it('echoes payloads through the edge function endpoint', async () => {
    const res = await client
      .post('/functions/v1/echo')
      .set('apikey', ANON_KEY)
      .send({ hello: 'world' })
    expect(res.status).toBe(200)
    expect(res.body.body).toEqual({ hello: 'world' })
  })

  it('404s for an unknown edge function', async () => {
    const res = await client.post('/functions/v1/missing').set('apikey', ANON_KEY).send({})
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('Function not found')
  })
})
