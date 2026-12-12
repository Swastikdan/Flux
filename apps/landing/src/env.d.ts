/// <reference types="astro/client" />

declare module "cloudflare:workers" {
  export const env: {
    ITCH_GAME_ID: string;
    ITCH_API_KEY: string;
  };
}
