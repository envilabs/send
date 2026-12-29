// Only on a developer's computer: sends each address to its own server, as Cloudflare does in production.
export default {
  fetch: (request, env) => (new URL(request.url).hostname === "share.localhost" ? env.SHARE : env.SEND).fetch(request),
} satisfies ExportedHandler<{ SEND: Fetcher; SHARE: Fetcher }>;
