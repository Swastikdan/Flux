/// <reference types="astro/client" />

declare module "cloudflare:workers" {
  export const env: {
    ITCH_GAME_ID: string;
    ITCH_API_KEY: string;
    ITCH_OWNER?: string;
    ITCH_OWNER_ID?: string;
  };
}
