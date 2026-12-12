import type { APIRoute } from "astro";
import { download } from "@flux/itch-downloads";
import { env } from "cloudflare:workers";

export const prerender = false;

export const ALL: APIRoute = ({ request }) => download(request, env);
