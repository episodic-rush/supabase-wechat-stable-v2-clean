import { describe, it, expect, beforeAll, afterAll } from '@jest/globals'
import { installWxShim } from './utils/wx'
import { ANON_KEY, uniqueEmail, uniqueName, unwrap, unwrapUser } from './utils/client'
import type { Server } from 'http'

installWxShim()

// eslint-disable-next-line @typescript-eslint/no-var-requires
import { createClient as createSupabaseClient } from '../src/index'

/**
 * Drives the published SDK entrypoint against the backend under test. In local
 * mode the backend is booted in-process; when APP_URL is set the same SDK calls
 * go to the deployed app, so this verifies the real client/server contract.
 */
describe('SDK against the backend under test', () => {
  let server: Server | undefined
  let baseUrl: string
  let supabase: any

  beforeAll(async () => {
    if (process.env.APP_URL) {
      baseUrl = process.env.APP_URL.replace(/\/$/, '')
      console.log(`[test] SDK running against deployed app: ${baseUrl}`)
    } else {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { createApp } = require('../server/app')
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const http = require('http')
      server = http.createServer(createApp()) as Server
      await new Promise<void>((resolve) => server!.listen(0, () => resolve()))
      const address = server!.address() as any
      baseUrl = `http://127.0.0.1:${address.port}`
      console.log('[test] SDK running locally with in-memory mocks')
    }
    supabase = createSupabaseClient(baseUrl, ANON_KEY)
  })

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()))
  })

  it('signs a user up and exposes the session', async () => {
    const email = uniqueEmail('sdk')
    const { data, error } = await supabase.auth.signUp({ email, password: 'secret123' })

    expect(error).toBeNull()
    expect(data.user).toBeTruthy()
    expect(unwrapUser(data.user)).toHaveProperty('id')
    expect(typeof data.session.access_token).toBe('string')

    const current = await supabase.auth.getSession()
    expect(current.error).toBeNull()
    expect(current.data.session).toBeTruthy()
  })

  it('signs in an existing user and reads the profile', async () => {
    const email = uniqueEmail('sdklogin')
    const signUpResult = await supabase.auth.signUp({ email, password: 'secret123' })
    expect(signUpResult.error).toBeNull()

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: 'secret123',
    })
    expect(error).toBeNull()
    expect(typeof data.session.access_token).toBe('string')

    const { data: userData, error: userError } = await supabase.auth.getUser()
    expect(userError).toBeNull()
    const user = unwrapUser(userData.user)
    expect(user).toHaveProperty('id')
    expect(user.email).toBe(email.toLowerCase())
  })

  it('surfaces an error object for invalid credentials', async () => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: uniqueEmail('nobody'),
      password: 'wrong-password',
    })

    expect(error).toBeTruthy()
    expect(typeof error.message).toBe('string')
    expect(data.session).toBeNull()
  })

  it('performs a full insert / select / update / delete cycle', async () => {
    const task = uniqueName('sdk_task')

    const inserted = await supabase.from('todos').insert({ task, done: false }).select()
    expect(inserted.error).toBeNull()
    expect(Array.isArray(inserted.data)).toBe(true)
    const row = inserted.data[0]
    expect(row.task).toBe(task)

    const selected = await supabase.from('todos').select('*').eq('id', row.id).single()
    expect(selected.error).toBeNull()
    expect(selected.data.task).toBe(task)

    const updated = await supabase.from('todos').update({ done: true }).eq('id', row.id).select()
    expect(updated.error).toBeNull()
    expect(updated.data[0].done).toBe(true)

    const deleted = await supabase.from('todos').delete().eq('id', row.id).select()
    expect(deleted.error).toBeNull()

    const afterDelete = await supabase.from('todos').select('*').eq('id', row.id)
    expect(afterDelete.error).toBeNull()
    expect(afterDelete.data).toHaveLength(0)
  })

  it('calls a database function through rpc()', async () => {
    const { data, error } = await supabase.rpc('add', { a: 4, b: 6 })
    expect(error).toBeNull()
    expect(data).toBe(10)
  })

  it('manages a storage bucket through the storage client', async () => {
    const id = uniqueName('sdkbucket').toLowerCase()

    const created = await supabase.storage.createBucket(id, { public: true })
    expect(created.error).toBeNull()

    const fetched = await supabase.storage.getBucket(id)
    expect(fetched.error).toBeNull()
    expect(unwrap(fetched.data)).toHaveProperty('id', id)

    const removed = await supabase.storage.deleteBucket(id)
    expect(removed.error).toBeNull()
  })
})
