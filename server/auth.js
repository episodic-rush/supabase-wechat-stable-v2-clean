'use strict'
const express = require('express')
const jwt = require('./jwt')
const { store, uuid, hashPassword, verifyPassword } = require('./store')

const ACCESS_TOKEN_TTL = 3600

function publicUser(user) {
  return {
    id: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email || '',
    phone: user.phone || '',
    email_confirmed_at: user.email ? user.created_at : undefined,
    phone_confirmed_at: user.phone ? user.created_at : undefined,
    confirmed_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at || user.created_at,
    app_metadata: { provider: user.email ? 'email' : 'phone', providers: [] },
    user_metadata: user.user_metadata || {},
    identities: [],
    created_at: user.created_at,
    updated_at: user.updated_at,
  }
}

// Shape matches what the SDK's _sessionResponse() expects:
// access_token/refresh_token/expires_in at the top level plus `user`.
function makeSession(user) {
  const access_token = jwt.sign(
    {
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: 'authenticated',
      aud: 'authenticated',
    },
    ACCESS_TOKEN_TTL
  )
  const refresh_token = uuid().replace(/-/g, '')
  store.refreshTokens.set(refresh_token, user.id)
  return {
    access_token,
    token_type: 'bearer',
    expires_in: ACCESS_TOKEN_TTL,
    refresh_token,
    user: publicUser(user),
  }
}

function authError(res, status, message, code) {
  return res
    .status(status)
    .json({ code: code || status, msg: message, error_description: message, message })
}

// Extracts the bearer token, ignoring the anon apikey used as a fallback.
function bearer(req) {
  const header = req.get('authorization') || ''
  const match = header.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : null
}

function requireUser(req, res) {
  const token = bearer(req)
  if (!token) {
    authError(res, 401, 'This endpoint requires a Bearer token')
    return null
  }
  if (store.revokedTokens.has(token)) {
    authError(res, 401, 'Invalid token')
    return null
  }
  const payload = jwt.verify(token)
  if (!payload || !payload.sub) {
    authError(res, 401, 'invalid claim: missing sub claim')
    return null
  }
  const user = store.users.get(payload.sub)
  if (!user) {
    authError(res, 404, 'User not found')
    return null
  }
  return user
}

function createAuthRouter() {
  const router = express.Router()

  router.get('/health', (req, res) =>
    res.json({
      name: 'GoTrue',
      version: '2',
      description: 'GoTrue is a user registration and authentication API',
    })
  )
  router.get('/settings', (req, res) =>
    res.json({
      external: { email: true, phone: true },
      disable_signup: false,
      mailer_autoconfirm: true,
      phone_autoconfirm: true,
    })
  )

  // POST /auth/v1/signup
  router.post('/signup', (req, res) => {
    const body = req.body || {}
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
    const password = body.password

    if (!email && !phone) {
      return authError(res, 400, 'To signup, please provide your email or phone number')
    }
    if (typeof password !== 'string' || password.length < 6) {
      return authError(res, 422, 'Password should be at least 6 characters')
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return authError(res, 400, 'Unable to validate email address: invalid format')
    }
    if (email && store.usersByEmail.has(email)) {
      return authError(res, 422, 'User already registered')
    }
    if (phone && store.usersByPhone.has(phone)) {
      return authError(res, 422, 'User already registered')
    }

    const now = new Date().toISOString()
    const user = {
      id: uuid(),
      email,
      phone,
      password: hashPassword(password),
      user_metadata: body.data && typeof body.data === 'object' ? body.data : {},
      created_at: now,
      updated_at: now,
    }
    store.users.set(user.id, user)
    if (email) store.usersByEmail.set(email, user.id)
    if (phone) store.usersByPhone.set(phone, user.id)

    // autoconfirm on: return a full session so the SDK stores it
    return res.status(200).json(makeSession(user))
  })

  // POST /auth/v1/token?grant_type=password | refresh_token
  router.post('/token', (req, res) => {
    const grantType = req.query.grant_type
    const body = req.body || {}

    if (grantType === 'refresh_token') {
      const token = body.refresh_token
      const userId = token ? store.refreshTokens.get(token) : null
      if (!userId) return authError(res, 400, 'Invalid Refresh Token: Refresh Token Not Found')
      const user = store.users.get(userId)
      if (!user) return authError(res, 400, 'Invalid Refresh Token: User Not Found')
      store.refreshTokens.delete(token) // rotate
      return res.status(200).json(makeSession(user))
    }

    if (grantType === 'password') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
      if (!email && !phone) {
        return authError(res, 400, 'Missing email or phone')
      }
      const userId = email ? store.usersByEmail.get(email) : store.usersByPhone.get(phone)
      const user = userId ? store.users.get(userId) : null
      // same message for unknown user and bad password, as GoTrue does
      if (!user || !verifyPassword(body.password, user.password)) {
        return authError(res, 400, 'Invalid login credentials')
      }
      user.last_sign_in_at = new Date().toISOString()
      return res.status(200).json(makeSession(user))
    }

    return authError(res, 400, `unsupported_grant_type: ${grantType}`)
  })

  // GET /auth/v1/user
  router.get('/user', (req, res) => {
    const user = requireUser(req, res)
    if (!user) return undefined
    return res.status(200).json(publicUser(user))
  })

  // PUT /auth/v1/user
  router.put('/user', (req, res) => {
    const user = requireUser(req, res)
    if (!user) return undefined
    const body = req.body || {}

    if (typeof body.email === 'string' && body.email.trim()) {
      const email = body.email.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return authError(res, 400, 'Unable to validate email address: invalid format')
      }
      const owner = store.usersByEmail.get(email)
      if (owner && owner !== user.id) {
        return authError(res, 422, 'A user with this email address has already been registered')
      }
      if (user.email) store.usersByEmail.delete(user.email)
      user.email = email
      store.usersByEmail.set(email, user.id)
    }
    if (typeof body.password === 'string') {
      if (body.password.length < 6) {
        return authError(res, 422, 'Password should be at least 6 characters')
      }
      user.password = hashPassword(body.password)
    }
    if (body.data && typeof body.data === 'object') {
      user.user_metadata = { ...user.user_metadata, ...body.data }
    }
    user.updated_at = new Date().toISOString()
    return res.status(200).json(publicUser(user))
  })

  // POST /auth/v1/logout
  router.post('/logout', (req, res) => {
    const token = bearer(req)
    if (!token) return authError(res, 401, 'This endpoint requires a Bearer token')
    const payload = jwt.verify(token)
    if (!payload) return authError(res, 401, 'Invalid token')
    store.revokedTokens.add(token)
    for (const [rt, uid] of store.refreshTokens.entries()) {
      if (uid === payload.sub) store.refreshTokens.delete(rt)
    }
    return res.status(204).send()
  })

  // POST /auth/v1/recover
  router.post('/recover', (req, res) => {
    const email = (req.body && req.body.email) || ''
    if (!email) return authError(res, 400, 'Missing email')
    // always 200 so the endpoint does not leak account existence
    return res.status(200).json({})
  })

  return router
}

module.exports = { createAuthRouter, requireUser, publicUser, bearer }
