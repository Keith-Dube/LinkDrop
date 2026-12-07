export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function readJson(request: Request): Promise<unknown> {
  const body: unknown = await request.json().catch(() => null)
  return body
}

export function json(body: object, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function withBrowserCors(appOrigin: string, handler: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin')
    if (origin && origin !== appOrigin) return json({ error: 'Origin is not allowed.' }, 403)

    const response = request.method === 'OPTIONS'
      ? new Response(null, { status: 204 })
      : await handler(request).catch(() => {
        console.error('Unexpected error in public payment function')
        return json({ error: 'Payments are temporarily unavailable. Please try again.' }, 500)
      })
    response.headers.set('Vary', 'Origin')
    if (origin) {
      response.headers.set('Access-Control-Allow-Origin', origin)
      response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
      response.headers.set(
        'Access-Control-Allow-Headers',
        'authorization, apikey, content-type, x-client-info, x-region, x-supabase-api-version',
      )
    }
    return response
  }
}
