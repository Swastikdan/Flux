const canonical = "flux.swastik.workers.dev";

export default {
  fetch(request) {
    const target = new URL(request.url);
    target.hostname = canonical;
    const status = request.method === "GET" || request.method === "HEAD" ? 301 : 308;
    return new Response(null, { status, headers: { Location: target.href } });
  },
};
