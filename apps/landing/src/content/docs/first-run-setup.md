---
title: First-run setup
description: Create the Flux Server owner account and add your first library folder.
group: Server
order: 6
lede: The first-run page creates the owner account and starts your first library scan.
---

1. Open `http://localhost:8765/setup` on the server computer. The owner account can only be created from that computer.
2. Create the owner username and password.
3. Add at least one movie or TV root folder. Scanning starts automatically.
4. Open `http://localhost:8765` to use the web library.

<div class="callout">
  <p><strong>Setup is local only.</strong> If setup is rejected, confirm that you are using the server computer itself. Remote owner setup is blocked on purpose.</p>
</div>

## Open the web app

The web app ships with the server. Do not serve `web/` from a separate host, because the API and UI must share an address.

To watch on another device, continue with [Pair a device](/docs/pair-a-device).
