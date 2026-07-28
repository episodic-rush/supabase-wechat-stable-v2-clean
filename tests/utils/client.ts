import request from 'supertest'
import type { Server } from 'http'

export interface TestClient {
  post(path: string): request.Test
  get(path: string): request.Test
  patch(path: string): request.Test
  put(path: string): request.Test
  delete(path: string): request.Test
  close(): Promise<void>
}

// Deployed mode: hit a real URL over HTTP
class RemoteClient implements TestClient {
  constructor(private baseUrl: string) {}
  post(path: string) {
    return request(this.baseUrl).post(path)
  }
  get(path: string) {
    return request(this.baseUrl).get(path)
  }
  patch(path: string) {
    return request(this.baseUrl).patch(path)
  }
  put(path: string) {
    return request(this.baseUrl).put(path)
  }
  delete(path: string) {
    return request(this.baseUrl).delete(path)
  }
  async close() {}
}

// Local mode: boot the Supabase-compatible backend in-process with an in-memory store
class LocalClient implements TestClient {
  private server: Server | undefined

  async init() {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createApp } = require('../../server/app')
    const http = require('http')
    const app = createApp()
    this.server = http.createServer(app) as Server
    await new Promise<void>((resolve) => this.server!.listen(0, () => resolve()))
  }

  private get target(): Server {
    if (!this.server) throw new Error('LocalClient not initialized')
    return this.server
  }

  post(path: string) {
    return request(this.target).post(path)
  }
  get(path: string) {
    return request(this.target).get(path)
  }
  patch(path: string) {
    return request(this.target).patch(path)
  }
  put(path: string) {
    return request(this.target).put(path)
  }
  delete(path: string) {
    return request(this.target).delete(path)
  }

  async close() {
    if (!this.server) return
    await new Promise<void>((resolve) => this.server!.close(() => resolve()))
    this.server = undefined
  }
}

export async function createClient(): Promise<TestClient> {
  const appUrl = process.env.APP_URL
  if (appUrl) {
    console.log(`[test] Running against deployed app: ${appUrl}`)
    return new RemoteClient(appUrl.replace(/\/$/, ''))
  }
  console.log('[test] Running locally with in-memory mocks')
  const client = new LocalClient()
  await client.init()
  return client
}

/** The anon apikey sent with every request, matching Supabase clients. */
export const ANON_KEY = process.env.SUPABASE_ANON_KEY || 'anon-key'

/** Unique-per-run identifiers so tests never collide on a shared/real database. */
export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`
}

export function uniqueName(prefix = 'item'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

/**
 * This WeChat fork's `_handleRequest` resolves the raw response object instead of
 * `await result.json()`, so some SDK helpers return the payload nested under
 * `.data` while others (those with an `xform`) already unwrap it. Tests assert on
 * the payload itself, so normalise both shapes here.
 */
export function unwrap<T = any>(value: any): T {
  if (value && typeof value === 'object' && 'data' in value && 'status' in value && 'ok' in value) {
    return value.data as T
  }
  return value as T
}

/**
 * Resolves the user record from an SDK auth result. Depending on the endpoint the
 * unwrapped payload is either the user itself (GET /user) or a session body with
 * the user nested under `.user` (POST /signup).
 */
export function unwrapUser(value: any): any {
  const payload = unwrap<any>(value)
  if (payload && typeof payload === 'object' && payload.user) return unwrap(payload.user)
  return payload
}
