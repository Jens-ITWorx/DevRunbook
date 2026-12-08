const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Adds an explicit same-origin boundary around Better Auth's own CSRF checks. */
export function handleAuthRequest(
  request: Request,
  handler: (request: Request) => Promise<Response>,
  publicBaseUrl: string,
  invalidOriginResponse?: () => Response,
): Promise<Response> {
  if (!safeMethods.has(request.method)) {
    const expectedOrigin = new URL(publicBaseUrl).origin
    const origin = request.headers.get('origin')
    const fetchSite = request.headers.get('sec-fetch-site')
    if (
      (origin !== null && origin !== expectedOrigin) ||
      fetchSite === 'cross-site'
    ) {
      return Promise.resolve(
        invalidOriginResponse?.() ??
          Response.json(
            { code: 'INVALID_ORIGIN', message: 'Invalid request origin' },
            { status: 403 },
          ),
      )
    }
  }
  return handler(request)
}
