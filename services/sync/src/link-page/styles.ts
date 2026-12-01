/** Stylesheet for the device-approval page (inlined under the CSP nonce). */
export const styles = `
  @font-face {
    font-family: "Archivo"; font-style: normal; font-weight: 100 900; font-display: swap;
    src: url("/assets/archivo.woff2") format("woff2-variations"), url("/assets/archivo.woff2") format("woff2");
  }
  :root {
    color-scheme: dark;
    --bg: #09090b; --card: #131316; --card-2: #1b1b20; --line: #2a2a31; --line-2: #3a3a43;
    --text: #f5f5f6; --muted: #a0a0ab; --quiet: #6e6e78; --accent: #f5f5f6; --accent-text: #0b0b0d;
    --brand: #f5f5f6; --ok: #4ade80; --danger: #f87171;
    font-family: "Archivo", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; }
  body {
    min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 32px 16px; background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased;
    background-image: radial-gradient(60rem 30rem at 50% -10rem, #ffffff0d, transparent 70%);
  }
  .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 24px; font-size: 1.3rem; font-weight: 900; letter-spacing: -.02em; }
  .logo { width: 30px; height: 31px; display: block; }
  .logo svg { width: 100%; height: 100%; display: block; }
  main { width: min(440px, 100%); background: var(--card); border: 1px solid var(--line); border-radius: 22px;
         padding: 28px; box-shadow: 0 30px 80px #0009; }
  h1 { font-size: 1.4rem; font-weight: 800; line-height: 1.25; margin: 0 0 6px; letter-spacing: -.02em; }
  p { color: var(--muted); line-height: 1.5; margin: 0; font-size: .94rem; }
  .lead { margin-bottom: 22px; }
  .optional { font-weight: 400; color: var(--quiet); }
  label { display: block; font-size: .82rem; font-weight: 600; color: var(--muted); margin: 0 0 7px; }
  .field { margin-bottom: 14px; }
  input {
    width: 100%; font: inherit; font-size: 1rem; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--line-2);
    background: var(--bg); color: var(--text); outline: none; transition: border-color .15s, box-shadow .15s;
  }
  input:focus { border-color: var(--quiet); box-shadow: 0 0 0 3px #ffffff1a; }
  input.code { font: 700 1.7rem ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .28em; text-align: center;
               text-transform: uppercase; padding: 14px 10px; }
  input.otp { font: 600 1.35rem ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .4em; text-align: center; }
  button {
    width: 100%; font: inherit; font-size: .98rem; font-weight: 650; padding: 12px 16px; border-radius: 12px; border: 0;
    background: var(--accent); color: var(--accent-text); cursor: pointer; transition: transform .1s, opacity .15s, background .15s;
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  }
  button:hover { opacity: .92; } button:active { transform: scale(.985); }
  button[disabled] { opacity: .45; cursor: default; transform: none; }
  button.ghost { background: transparent; color: var(--muted); border: 1px solid var(--line-2); }
  button.ghost:hover { color: var(--text); border-color: var(--quiet); opacity: 1; }
  button.link { width: auto; padding: 0; background: none; color: var(--text); font-weight: 600; font-size: .88rem;
                text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--quiet); }
  .row { display: flex; gap: 10px; } .row > * { flex: 1; }
  .stack > * + * { margin-top: 10px; }
  .tabs { display: grid; grid-template-columns: 1fr 1fr; padding: 4px; gap: 4px; background: var(--bg); border: 1px solid var(--line);
          border-radius: 13px; margin-bottom: 18px; }
  .tabs button { background: transparent; color: var(--muted); padding: 9px; font-size: .9rem; border-radius: 9px; }
  .tabs button[aria-selected="true"] { background: var(--card-2); color: var(--text); box-shadow: 0 1px 0 #ffffff0d inset; }
  .divider { height: 1px; background: var(--line); margin: 22px 0; }
  .meta { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 12px; font-size: .88rem; color: var(--muted); }
  .account { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 14px; background: var(--card-2);
             border: 1px solid var(--line); margin-bottom: 18px; }
  .avatar { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; flex: none;
            background: var(--line-2); color: var(--text); }
  .account .who { flex: 1; min-width: 0; }
  .account .who strong { display: block; font-size: .95rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .account .who span { font-size: .8rem; color: var(--quiet); }
  .status { min-height: 1.3em; margin-top: 14px; font-size: .9rem; color: var(--muted); }
  .status.error { color: var(--danger); } .status.ok { color: var(--ok); }
  .steps { display: flex; gap: 6px; margin-bottom: 18px; }
  .steps span { height: 4px; flex: 1; border-radius: 4px; background: var(--line); }
  .steps span.on { background: var(--brand); }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent;
             animation: spin .7s linear infinite; flex: none; }
  .loading { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 34px 0 20px; color: var(--muted); }
  .loading .spinner { width: 28px; height: 28px; color: var(--text); }
  .skeleton { height: 46px; border-radius: 12px; width: 100%;
              background: linear-gradient(90deg, var(--card-2) 0%, #24242a 50%, var(--card-2) 100%); background-size: 200% 100%;
              animation: shimmer 1.2s ease-in-out infinite; }
  .done { text-align: center; padding: 8px 0 4px; }
  .check { width: 64px; height: 64px; margin: 0 auto 16px; border-radius: 50%; display: grid; place-items: center;
           background: #4ade8022; color: var(--ok); font-size: 30px; font-weight: 800; }
  .hint { font-size: .8rem; color: var(--quiet); margin-top: 18px; text-align: center; line-height: 1.5; }
  footer { margin-top: 18px; font-size: .78rem; color: var(--quiet); text-align: center; }
  #clerk-captcha:empty { display: none; }
  #clerk-captcha { margin: 4px 0 14px; }
  [hidden] { display: none !important; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .spinner, .skeleton { animation: none; } }
  @media (max-width: 480px) { main { padding: 22px 18px; border-radius: 18px; } }
`;
