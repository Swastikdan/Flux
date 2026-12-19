import { env } from "cloudflare:workers";
import { handleGameRequest } from "@flux/itch-downloads";
import type { APIRoute } from "astro";

export const prerender = false;

export const ALL: APIRoute = ({ request }) => handleGameRequest(request, env);
