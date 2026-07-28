import { describe, it, expect, beforeAll, afterAll } from '@jest/globals'
import { createClient, TestClient, ANON_KEY, uniqueEmail } from './utils/client'

// Endpoints exercised here are exactly those the SDK's auth client calls:
// POST /auth/v1/signup, POST /auth/v1/token, GET|PUT /auth/v1/user, POST /auth/v1/logout
describe('Auth flow (GoTrue compatible)', () => {
  let client: TestClient

  beforeAll(async () => {
    client = await createClient()
  })
  afterAll(async () => {
    await client.close()
  })

  const signUp = (email: string, password: string) =>
    client
      .post('/auth/v1/signup')
      .set('apikey', ANON_KEY)
      .set('Authorization', `Bearer ${ANON_KEY}`)
      .send({ email, password, data: {} })

  it('POST /auth/v1/signup creates a user and returns a session', async () => {
    const res = await signUp(uniqueEmail('signup'), 'secret123')

    expect([200, 201]).toContain(res.status)
    expect(res.body).toHaveProperty('access_token')
    expect(typeof res.body.access_token).toBe('string')
    expect(res.body).toHaveProperty('refresh_token')
    expect(res.body).toHaveProperty('expires_in')
    expect(typeof res.body.expires_in).toBe('number')
    expect(res.body).toHaveProperty('user')
    expect(res.body.user).toHaveProperty('id')
  })

  it('POST /auth/v1/signup rejects a short password', async () => {
    const res = await signUp(uniqueEmail('shortpw'), '123')
    expect([400, 422]).toContain(res.status)
  })

  it('POST /auth/v1/signup rejects a request with no email or phone', async () => {
    const res = await client
      .post('/auth/v1/signup')
      .set('apikey', ANON_KEY)
      .send({ password: 'secret123' })
    expect([400, 422]).toContain(res.status)
  })

  it('POST /auth/v1/token?grant_type=password logs in with valid credentials', async () => {
    const email = uniqueEmail('login')
    const created = await signUp(email, 'secret123')
    expect([200, 201]).toContain(created.status)

    const res = await client
      .post('/auth/v1/token?grant_type=password')
      .set('apikey', ANON_KEY)
      .send({ email, password: 'secret123' })

    expect(res.status).toBe(200)
    expect(typeof res.body.access_token).toBe('string')
    expect(res.body.user).toHaveProperty('id')
    expect(res.body.user.email).toBe(email.toLowerCase())
  })

  it('POST /auth/v1/token?grant_type=password rejects a wrong password', async () => {
    const email = uniqueEmail('badpw')
    await signUp(email, 'secret123')

    const res = await client
      .post('/auth/v1/token?grant_type=password')
      .set('apikey', ANON_KEY)
      .send({ email, password: 'not-the-password' })

    expect([400, 401]).toContain(res.status)
    expect(res.body).not.toHaveProperty('access_token')
  })

  it('GET /auth/v1/user returns the profile for a valid token', async () => {
    const email = uniqueEmail('me')
    const created = await signUp(email, 'secret123')
    const token = created.body.access_token

    const res = await client
      .get('/auth/v1/user')
      .set('apikey', ANON_KEY)
      .set('Authorization', `Bearer ${token}`)

    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('id')
    expect(res.body.email).toBe(email.toLowerCase())
  })

  it('GET /auth/v1/user rejects a missing or invalid token', async () => {
    const missing = await client.get('/auth/v1/user').set('apikey', ANON_KEY)
    expect([400, 401]).toContain(missing.status)

    const invalid = await client
      .get('/auth/v1/user')
      .set('apikey', ANON_KEY)
      .set('Authorization', 'Bearer not-a-valid-jwt')
    expect([400, 401, 403]).toContain(invalid.status)
  })

  it('PUT /auth/v1/user updates user metadata for an authenticated user', async () => {
    const created = await signUp(uniqueEmail('update'), 'secret123')
    const token = created.body.access_token
    const nickname = `nick_${Date.now()}`

    const res = await client
      .put('/auth/v1/user')
      .set('apikey', ANON_KEY)
      .set('Authorization', `Bearer ${token}`)
      .send({ data: { nickname } })

    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('id')
    expect(res.body.user_metadata).toMatchObject({ nickname })
  })

  it('POST /auth/v1/token?grant_type=refresh_token exchanges a refresh token', async () => {
    const created = await signUp(uniqueEmail('refresh'), 'secret123')
    const refreshToken = created.body.refresh_token

    const res = await client
      .post('/auth/v1/token?grant_type=refresh_token')
      .set('apikey', ANON_KEY)
      .send({ refresh_token: refreshToken })

    expect(res.status).toBe(200)
    expect(typeof res.body.access_token).toBe('string')
    expect(typeof res.body.refresh_token).toBe('string')
  })

  it('POST /auth/v1/token?grant_type=refresh_token rejects an unknown token', async () => {
    const res = await client
      .post('/auth/v1/token?grant_type=refresh_token')
      .set('apikey', ANON_KEY)
      .send({ refresh_token: `invalid-${Date.now()}` })

    expect([400, 401]).toContain(res.status)
  })

  it('POST /auth/v1/logout ends the session', async () => {
    const created = await signUp(uniqueEmail('logout'), 'secret123')
    const token = created.body.access_token

    const res = await client
      .post('/auth/v1/logout')
      .set('apikey', ANON_KEY)
      .set('Authorization', `Bearer ${token}`)

    expect([200, 204]).toContain(res.status)
  })
})
