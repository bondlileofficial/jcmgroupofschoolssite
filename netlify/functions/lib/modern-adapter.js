function adapt(handler) {
  return async (request) => {
    const result = await handler({
      httpMethod: request.method,
      headers: Object.fromEntries(request.headers),
      body: request.method === 'GET' || request.method === 'HEAD' ? null : await request.text(),
    });
    return new Response(result.body, { status: result.statusCode, headers: result.headers });
  };
}

module.exports = adapt;
