/**
 * The SDK targets WeChat mini-programs, so it calls the global `wx` APIs for
 * networking (`wx.request`) and session storage (`wx.*StorageSync`).
 * This installs a Node-backed shim so the real SDK can be exercised in tests.
 */
export function installWxShim(): void {
  const storage = new Map<string, string>()

  ;(globalThis as any).wx = {
    request({ url, data, method, header, success, fail }: any) {
      const httpMethod = (method || 'GET').toUpperCase()
      const body =
        data === undefined || data === null || httpMethod === 'GET' || httpMethod === 'HEAD'
          ? undefined
          : typeof data === 'string'
          ? data
          : JSON.stringify(data)

      fetch(url, { method: httpMethod, headers: header || {}, body })
        .then(async (res) => {
          const text = await res.text()
          let parsed: any = text
          try {
            parsed = text.length ? JSON.parse(text) : ''
          } catch {
            /* keep the raw text when the body is not JSON */
          }
          success({
            statusCode: res.status,
            data: parsed,
            header: Object.fromEntries(res.headers.entries()),
          })
        })
        .catch((err) => fail(err))
    },
    setStorageSync: (key: string, value: string) => storage.set(key, value),
    getStorageSync: (key: string) => (storage.has(key) ? storage.get(key) : ''),
    removeStorageSync: (key: string) => storage.delete(key),
  }
}
