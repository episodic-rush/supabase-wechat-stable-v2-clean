import { createClient, TestClient, ANON_KEY, uniqueEmail } from './utils/client'

describe('auth (GoTrue-compatible) flows', () => {
  let client: TestClient

  beforeAll(async () => {
    client = await createClient()
  })

  afterAll(async () => {
    await client.close()
  })

  const signUp = (email: string, password: string, data?: Record<string, unknown>) =>
    client.post('/auth/v1/signup').set('apikey', ANON_KEY).send({ email, password, data })

  const signIn = (email: string, password: string) =>
    client
      .post('/auth/v1/token?grant_type=password')
      .set('apikey', ANON_KEY)
      .send({ email, password })

  describe('signup', () => {
    it('creates a user and returns a session', async () => {
      const email = uniqueEmail()
      const res = await signUp(email, 'secret123', { name: 'Ada' })

      expect(res.status).toBe(200)
      expect(typeof res.body.access_token).toBe('string')
      expect(typeof res.body.refresh_token).toBe('string')
      expect(res.body.token_type).toBe('bearer')
      expect(res.body.expires_in).toBeGreaterThan(0)
      expect(res.body.user.email).toBe(email)
      expect(res.body.user.user_metadata).toEqual({ name: 'Ada' })
      expect(res.body.user.role).toBe('authenticated')
      expect(res.body.user).not.toHaveProperty('password')
    })

    it('rejects signup without email or phone', async () => {
      const res = await client
        .post('/auth/v1/signup')
        .set('apikey', ANON_KEY)
        .send({ password: 'secret123' })
      expect(res.status).toBe(400)
      expect(res.body.msg).toMatch(/email or phone/i)
    })

    it('rejects a password shorter than 6 characters', async () => {
      const res = await signUp(uniqueEmail(), 'abc')
      expect(res.status).toBe(422)
      expect(res.body.msg).toMatch(/at least 6 characters/i)
    })

    it('rejects a malformed email address', async () => {
      const res = await signUp('not-an-email', 'secret123')
      expect(res.status).toBe(400)
      expect(res.body.msg).toMatch(/invalid format/i)
    })

    it('rejects a duplicate registration', async () => {
      const email = uniqueEmail('dupe')
      expect((await signUp(email, 'secret123')).status).toBe(200)

      const res = await signUp(email, 'secret123')
      expect(res.status).toBe(422)
      expect(res.body.msg).toMatch(/already registered/i)
    })

    it('supports phone signup', async () => {
      const phone = `+1555${Date.now().toString().slice(-7)}`
      const res = await client
        .post('/auth/v1/signup')
        .set('apikey', ANON_KEY)
        .send({ phone, password: 'secret123' })
      expect(res.status).toBe(200)
      expect(res.body.user.phone).toBe(phone)
    })
  })

  describe('sign in with password', () => {
    it('returns a fresh session for valid credentials', async () => {
      const email = uniqueEmail('login')
      await signUp(email, 'secret123')

      const res = await signIn(email, 'secret123')
      expect(res.status).toBe(200)
      expect(res.body.user.email).toBe(email)
      expect(typeof res.body.access_token).toBe('string')
      expect(res.body.user.last_sign_in_at).toBeTruthy()
    })

    it('rejects a wrong password', async () => {
      const email = uniqueEmail('wrongpw')
      await signUp(email, 'secret123')

      const res = await signIn(email, 'not-the-password')
      expect(res.status).toBe(400)
      expect(res.body.msg).toMatch(/invalid login credentials/i)
    })

    it('does not reveal whether an account exists', async () => {
      const res = await signIn(uniqueEmail('ghost'), 'secret123')
      expect(res.status).toBe(400)
      expect(res.body.msg).toMatch(/invalid login credentials/i)
    })

    it('rejects an unsupported grant type', async () => {
      const res = await client
        .post('/auth/v1/token?grant_type=magic')
        .set('apikey', ANON_KEY)
        .send({})
      expect(res.status).toBe(400)
      expect(res.body.msg).toMatch(/unsupported_grant_type/i)
    })
  })

  describe('refresh token grant', () => {
    it('exchanges and rotates a refresh token', async () => {
      const email = uniqueEmail('refresh')
      const session = (await signUp(email, 'secret123')).body

      const refreshed = await client
        .post('/auth/v1/token?grant_type=refresh_token')
        .set('apikey', ANON_KEY)
        .send({ refresh_token: session.refresh_token })

      expect(refreshed.status).toBe(200)
      expect(refreshed.body.user.email).toBe(email)
      expect(refreshed.body.refresh_token).not.toBe(session.refresh_token)

      // the old token is single-use
      const reuse = await client
        .post('/auth/v1/token?grant_type=refresh_token')
        .set('apikey', ANON_KEY)
        .send({ refresh_token: session.refresh_token })
      expect(reuse.status).toBe(400)
      expect(reuse.body.msg).toMatch(/invalid refresh token/i)
    })

    it('rejects an unknown refresh token', async () => {
      const res = await client
        .post('/auth/v1/token?grant_type=refresh_token')
        .set('apikey', ANON_KEY)
        .send({ refresh_token: 'nope' })
      expect(res.status).toBe(400)
    })
  })

  describe('current user', () => {
    it('returns the user for a valid bearer token', async () => {
      const email = uniqueEmail('me')
      const session = (await signUp(email, 'secret123')).body

      const res = await client
        .get('/auth/v1/user')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)

      expect(res.status).toBe(200)
      expect(res.body.email).toBe(email)
      expect(res.body.id).toBe(session.user.id)
    })

    it('requires a bearer token', async () => {
      const res = await client.get('/auth/v1/user').set('apikey', ANON_KEY)
      expect(res.status).toBe(401)
    })

    it('rejects a forged token', async () => {
      const res = await client
        .get('/auth/v1/user')
        .set('apikey', ANON_KEY)
        .set('Authorization', 'Bearer not.a.jwt')
      expect(res.status).toBe(401)
    })

    it('updates user metadata and email', async () => {
      const session = (await signUp(uniqueEmail('update'), 'secret123', { plan: 'free' })).body
      const newEmail = uniqueEmail('updated')

      const res = await client
        .put('/auth/v1/user')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)
        .send({ email: newEmail, data: { plan: 'pro' } })

      expect(res.status).toBe(200)
      expect(res.body.email).toBe(newEmail)
      expect(res.body.user_metadata.plan).toBe('pro')
    })

    it('rejects updating to an email owned by someone else', async () => {
      const taken = uniqueEmail('taken')
      await signUp(taken, 'secret123')
      const session = (await signUp(uniqueEmail('other'), 'secret123')).body

      const res = await client
        .put('/auth/v1/user')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)
        .send({ email: taken })

      expect(res.status).toBe(422)
      expect(res.body.msg).toMatch(/already been registered/i)
    })

    it('rejects a too-short password update', async () => {
      const session = (await signUp(uniqueEmail('pw'), 'secret123')).body
      const res = await client
        .put('/auth/v1/user')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)
        .send({ password: '123' })
      expect(res.status).toBe(422)
    })

    it('lets a user sign in with an updated password', async () => {
      const email = uniqueEmail('rotate')
      const session = (await signUp(email, 'secret123')).body

      const update = await client
        .put('/auth/v1/user')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)
        .send({ password: 'brand-new-secret' })
      expect(update.status).toBe(200)

      expect((await signIn(email, 'brand-new-secret')).status).toBe(200)
      expect((await signIn(email, 'secret123')).status).toBe(400)
    })
  })

  describe('sign out', () => {
    it('revokes the access token', async () => {
      const session = (await signUp(uniqueEmail('logout'), 'secret123')).body

      const logout = await client
        .post('/auth/v1/logout')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)
      expect(logout.status).toBe(204)

      const after = await client
        .get('/auth/v1/user')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)
      expect(after.status).toBe(401)
    })

    it('invalidates the refresh token on sign out', async () => {
      const session = (await signUp(uniqueEmail('logout2'), 'secret123')).body
      await client
        .post('/auth/v1/logout')
        .set('apikey', ANON_KEY)
        .set('Authorization', `Bearer ${session.access_token}`)

      const res = await client
        .post('/auth/v1/token?grant_type=refresh_token')
        .set('apikey', ANON_KEY)
        .send({ refresh_token: session.refresh_token })
      expect(res.status).toBe(400)
    })

    it('requires a token to sign out', async () => {
      const res = await client.post('/auth/v1/logout').set('apikey', ANON_KEY)
      expect(res.status).toBe(401)
    })
  })

  describe('password recovery', () => {
    it('accepts a recovery request for a known email', async () => {
      const email = uniqueEmail('recover')
      await signUp(email, 'secret123')
      const res = await client.post('/auth/v1/recover').set('apikey', ANON_KEY).send({ email })
      expect(res.status).toBe(200)
    })

    it('does not leak account existence on recovery', async () => {
      const res = await client
        .post('/auth/v1/recover')
        .set('apikey', ANON_KEY)
        .send({ email: uniqueEmail('unknown') })
      expect(res.status).toBe(200)
    })

    it('requires an email for recovery', async () => {
      const res = await client.post('/auth/v1/recover').set('apikey', ANON_KEY).send({})
      expect(res.status).toBe(400)
    })
  })
})
